import { Suspense, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ChevronRight,
  ExternalLink,
  Layers,
  Loader2,
  Lock,
  MapPin,
  ReceiptText,
  Ruler,
  SearchCheck,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Tag,
  Trash2,
  Truck,
  WashingMachine,
  X,
} from 'lucide-react';
import {
  CARBON_DOM_CONTRACT,
  WARDROBE_CATEGORY_OPTIONS,
} from '../contracts/carbonDesignContract.ts';
import { keyStudioWhiteCutout, prepareUploadPreview } from '../services/backgroundRemovalService.ts';
import { promoteWishlistGarmentApi } from '../services/closetService.ts';
import { isGarmentWearCountUnresolved } from '../services/demoCalendarStore.ts';
import { getCurrentDeviceMemberId } from '../services/deviceOwner.ts';
import {
  LAUNDRY_BASKET_EVENT,
  loadLaundryBasket,
  pushLaundryBasketToServer,
  toggleLaundryBasketItem,
} from '../services/laundryBasketStore.ts';
import { fetchPickupConfig } from '../services/pickupClient.ts';
import { getPickupAccountKey } from '../services/pickupRequestModel.ts';
import { verifyGarmentPossession } from '../services/possessionCaptureService.ts';
import {
  buildResaleKitGarmentWithUnsavedEdits,
  formatGarmentAuthenticityEditedLabel,
} from '../shared/authenticityEditStatus.js';
import { buildGarmentEditPatch, mergeGarmentDetails, overlayEditedFields } from '../shared/garmentEditPatch.js';
import { costPerWear } from '../shared/costPerWear.js';
import { computeGarmentInventoryGrade, isSampleOrStarterGarment } from '../shared/inventoryRarityEngine.js';
import LivePossessionCamera from './camera/LivePossessionCamera.tsx';
import { getAuthenticityAction } from './authenticity/authenticityAction.ts';
import AuthenticityGuardModal from './authenticity/AuthenticityGuardModal.tsx';
import AuthenticityCertificateSheet from './authenticity/AuthenticityCertificateSheet.tsx';
import { isDefiniteClientRefusal, isOfflineQueuedGarmentResponse } from '../services/batchUploadRows.ts';
import { apiFetch, getConfiguredApiBaseUrl, getStoredToken, isSiteDemoUser } from '../utils/api.ts';
import {
  AUTH_CONTEXT_CHANGED_MESSAGE,
  ONLINE_ONLY_GARMENT_PHOTO_OFFLINE_MESSAGE,
  captureOfflineAuthContext,
  generateClientMutationId,
  isOfflineAuthContextCurrent,
} from '../utils/offlineSync.ts';
import { guardUserPermission } from '../utils/accessControl.ts';
import {
  formatCareSummaryTokens,
  resolveGarmentCareProfile,
  selectCareWashMethod,
} from '../utils/garmentCareEngine.ts';
import {
  localizeApiMessage,
  localizeBrandName,
  localizeColorName,
  localizeGarmentMemo,
  localizeGarmentName,
  localizeMaterialLabel,
  localizeSeason,
  tx,
} from '../utils/i18n.ts';
import { triggerHaptic, withPublicBaseUrl } from '../utils/nativeBridge.ts';
import {
  BAG_CARRY_STYLES,
  CATEGORIES,
  inferBagCarrySpec,
  resolveStudioSeedUrl,
} from '../shared/garmentTaxonomy.js';
import {
  FIT_OPTIONS,
  GARMENT_MATERIAL_OPTIONS,
  WAIST_TYPE_OPTIONS,
  formatGarmentDetailsSummary,
  normalizeGarmentMaterialKey,
} from '../shared/garmentMetadata.js';
import {
  formatMeasurementEntries,
  getAcquisitionBadgeLabel,
  isGarmentFieldLocked,
  parseLockedFields,
} from '../shared/garmentAcquisition.js';
import { parseSafePriceKrw } from '../shared/resaleListingProof.js';
import GarmentObject25D from './GarmentObject25D.jsx';
import NearbyCareMapModal from './NearbyCareMapModal.jsx';
import PickupRequestSheet from './PickupRequestSheet.tsx';
import ResaleListingKitModal from './ResaleListingKitModal.tsx';
import { ResponsiveSheetModal } from './common/AppUI.jsx';
import { lazyWithChunkRetry } from '../utils/lazyWithChunkRetry.ts';
import '../styles/garmentAcquisition.css';
import './StoreQuickCheckModal.css';

const GarmentLifeSheet = lazyWithChunkRetry(() => import('./life/GarmentLifeSheet.tsx'));

function resolveAssetUrl(rawUrl, category = 'top', subcategory = 'knit') {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) {
    return withPublicBaseUrl(resolveStudioSeedUrl('', category, subcategory));
  }
  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return trimmed;
  }
  return withPublicBaseUrl(trimmed);
}

async function loadGarmentSourceAsDataUrl(rawUrl) {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) return null;
  if (trimmed.startsWith('data:image/')) return trimmed;

  const resolvedUrl = new URL(withPublicBaseUrl(trimmed), document.baseURI);
  const apiOrigin = new URL(getConfiguredApiBaseUrl(), window.location.href).origin;
  const trusted =
    resolvedUrl.origin !== 'null' &&
    (resolvedUrl.origin === window.location.origin || resolvedUrl.origin === apiOrigin);
  const headers = {};
  const token = trusted ? getStoredToken() : null;
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(resolvedUrl.href, { credentials: trusted ? 'include' : 'omit', headers });
  if (!res.ok) return null;
  const blob = await res.blob();
  if (!blob || blob.size === 0 || blob.size > 8 * 1024 * 1024) return null;

  const objectUrl = URL.createObjectURL(blob);
  try {
    return await new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        try {
          const nw = img.naturalWidth || img.width;
          const nh = img.naturalHeight || img.height;
          if (!nw || !nh) {
            resolve(null);
            return;
          }
          const maxEdge = 1024;
          const scale = Math.min(1, maxEdge / Math.max(nw, nh));
          const w = Math.max(16, Math.round(nw * scale));
          const h = Math.max(16, Math.round(nh * scale));
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/jpeg', 0.92));
        } catch {
          resolve(null);
        } finally {
          canvas.width = 0;
          canvas.height = 0;
        }
      };
      img.onerror = () => resolve(null);
      img.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

const QUICK_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'FREE'];

const CARE_WASH_METHOD_OPTIONS = [
  { key: 'dry_clean_only', ko: '드라이클리닝', en: 'Dry Clean' },
  { key: 'wool_delicate', ko: '울·니트 코스', en: 'Wool Cycle' },
  { key: 'hand_wash', ko: '단독 손세탁', en: 'Hand Wash' },
  { key: 'machine_normal', ko: '일반 물세탁', en: 'Machine Wash' },
  { key: 'spot_clean', ko: '부분 케어', en: 'Spot Care' },
];

function hasStoredCareValues(stored) {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return false;
  return [
    'washMethod',
    'wash_method',
    'waterTempC',
    'water_temp_c',
    'tumbleDry',
    'tumble_dry',
    'bleach',
    'iron',
    'colorBleedRisk',
    'color_bleed_risk',
    'colorGroup',
    'color_group',
    'needsLaundryNet',
    'needs_laundry_net',
    'source',
  ].some((key) => stored[key] !== undefined && stored[key] !== null && stored[key] !== '');
}

function extractStoredCareProfile(garment) {
  let details = garment?.garment_details;
  if (typeof details === 'string') {
    try {
      details = JSON.parse(details);
    } catch {
      details = null;
    }
  }
  const stored =
    (details && typeof details === 'object'
      ? details.care_profile || details.careProfile
      : null) ||
    garment?.care_profile ||
    null;
  return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : null;
}

const CARE_TUMBLE_OPTIONS = [
  { key: 'no_tumble_flat', ko: '뉘어 건조 (건조기 불가)', en: 'Flat Dry' },
  { key: 'no_tumble_hang', ko: '그늘 건조 (건조기 불가)', en: 'Line Dry' },
  { key: 'low_heat', ko: '저온 건조', en: 'Low Heat' },
  { key: 'allowed', ko: '건조기 가능', en: 'Tumble OK' },
];

function ItemDetailContent({
  user,
  garment,
  closetGarments = [],
  realClosets = [],
  activeRealClosetKey = '',
  lang = 'ko',
  onClose,
  onUpdated,
  onDeleted,
  onPromotedToCloset,
  onTryInOutfits,
  onOpenCalendar,
  onRequestPremiumFeature,
  onXpAwarded,
  onProgressionUpdated,
  showToast,
}) {
  const isWishlistItem = Boolean(garment.is_wishlist);
  const isOfficialLocked = Boolean(garment.official_locked);
  const lockedFieldsList = parseLockedFields(garment.locked_fields ?? garment.locked_fields_json);
  const isFieldLocked = (field) => isGarmentFieldLocked(garment, field);
  const isCareLocked = isFieldLocked('garment_details') || isFieldLocked('care_profile');
  const hasAnyLockedField =
    isOfficialLocked && (lockedFieldsList === null ? true : lockedFieldsList.length > 0);
  const isPossessionVerified = Boolean(garment.possession_verified);
  const rarity =
    garment.rarity && garment.rarity.tokens
      ? garment.rarity
      : computeGarmentInventoryGrade(garment, [garment]);
  const isSampleItem = Boolean(rarity.isSampleItem) || isSampleOrStarterGarment(garment);
  const [liveVerifyOpen, setLiveVerifyOpen] = useState(false);
  const [verifyingPossession, setVerifyingPossession] = useState(false);
  const [authGuardOpen, setAuthGuardOpen] = useState(false);
  const [authCertOpen, setAuthCertOpen] = useState(false);
  const authenticityAction = getAuthenticityAction(
    String(garment.authenticity_status || 'unverified').toLowerCase(),
    lang,
    garment
  );
  const editedAuthLabel = formatGarmentAuthenticityEditedLabel(garment, lang);
  const canUseAuthenticityGuard =
    Boolean(user) &&
    Number(user?.id) > 0 &&
    !user?.isSampleDemo &&
    !isSiteDemoUser(user) &&
    !isSampleItem;
  const officialMeasurementEntries = formatMeasurementEntries(garment.official_measurements, lang);
  const acquisitionBadgeText = getAcquisitionBadgeLabel(garment.acquisition_type, lang);
  const activeRealClosetMeta =
    realClosets.find((c) => c.closetKey === activeRealClosetKey) || realClosets[0] || null;
  const isInSharedCloset = Boolean(
    !isWishlistItem &&
      realClosets.some(
        (c) => c.closetKey === garment.closet_owner && c.closetType === 'shared'
      )
  );
  const initialDisplayName = localizeGarmentName(garment.name || '', lang);
  const initialDisplayBrand = localizeBrandName(garment.brand || '', lang);
  const rawMemoSource = garment.fit_note || garment.memo || garment.notes || '';
  const initialDisplayMemo = localizeGarmentMemo(rawMemoSource, lang);

  const [initialBagSpec] = useState(() => inferBagCarrySpec(garment));
  const initialCategory = String(garment.category ?? '').trim();
  const [savedCategory, setSavedCategory] = useState(initialCategory);
  const initialCategoryLower = savedCategory.toLowerCase();
  /** @type {Array<{ key: string; label: string; labelKo?: string; defaultSubcategory: string }>} */
  const categoryOptions = [
    ...WARDROBE_CATEGORY_OPTIONS,
    { key: 'dress', label: tx(lang, '원피스', 'Dress'), defaultSubcategory: 'dress' },
    { key: 'jewelry', label: tx(lang, '주얼리', 'Jewelry'), defaultSubcategory: 'necklace' },
  ];
  if (
    initialCategoryLower &&
    !categoryOptions.some((opt) => opt.key.toLowerCase() === initialCategoryLower)
  ) {
    const matchedTaxonomy = CATEGORIES.find(
      (opt) => opt.key !== 'all' && opt.key.toLowerCase() === initialCategoryLower
    );
    categoryOptions.push({
      key: savedCategory,
      label: matchedTaxonomy
        ? tx(lang, matchedTaxonomy.label, matchedTaxonomy.labelEn)
        : initialCategoryLower === 'bag'
          ? tx(lang, '가방', 'Bag')
          : savedCategory,
      defaultSubcategory: initialCategoryLower === 'bag' ? 'bag' : '',
    });
  }
  const [viewMode, setViewMode] = useState('front'); // front | back | original
  const [name, setName] = useState(() => initialDisplayName);
  const [brand, setBrand] = useState(() => initialDisplayBrand);
  const [category, setCategory] = useState(() => initialCategory);
  const [categoryChanged, setCategoryChanged] = useState(false);
  // 소재 선택 박스가 첫 항목으로 잘못 떨어지지 않도록 표준 키로 정규화합니다.
  const initialNormalizedFabric = normalizeGarmentMaterialKey(garment.fabric);
  const [fabric, setFabric] = useState(() => initialNormalizedFabric);
  // 목록에 없는 기존 소재는 사용자가 바꾸지 않은 한 그대로 유지합니다.
  const [unlistedFabric] = useState(() => initialNormalizedFabric ? '' : garment.fabric || '');
  const effectiveFabric = fabric || unlistedFabric;
  const [fit, setFit] = useState(() => garment.fit || '');
  const [size, setSize] = useState(() => garment.size || '');
  const [price, setPrice] = useState(() =>
    garment.price > 0 ? String(garment.price) : garment.purchase_price > 0 ? String(garment.purchase_price) : ''
  );
  const [purchaseDate, setPurchaseDate] = useState(() => garment.purchase_date || '');
  const [purchaseStore, setPurchaseStore] = useState(() => garment.purchase_store || '');
  const [productCode, setProductCode] = useState(() => garment.product_code || '');
  const [materialComposition, setMaterialComposition] = useState(
    () => garment.material_composition || ''
  );
  const [careTip, setCareTip] = useState(() => garment.care_tip || '');
  const [garmentDetails, setGarmentDetails] = useState(() => garment.garment_details || {});
  const [storedCareProfile, setStoredCareProfile] = useState(() =>
    hasStoredCareValues(extractStoredCareProfile(garment))
      ? resolveGarmentCareProfile(garment)
      : null
  );
  const [careProfileEdited, setCareProfileEdited] = useState(false);
  // 저장된 세탁 프로필이 없을 때만 현재 소재·관리 문구 기준으로 추정값을 보여 줍니다.
  const careProfile = storedCareProfile
    ? storedCareProfile
    : resolveGarmentCareProfile({
        ...garment,
        fabric: effectiveFabric,
        material_composition: materialComposition,
        care_tip: careTip,
        garment_details: garmentDetails,
      });
  const [ownershipScope, setOwnershipScope] = useState(
    () => garment.ownership_scope || 'personal'
  );
  const [wishlistUrl, setWishlistUrl] = useState(() => garment.wishlist_url || '');
  const [dupChecking, setDupChecking] = useState(false);
  const [dupAnalysis, setDupAnalysis] = useState(null);
  const [dupCheckId, setDupCheckId] = useState(null);
  const [dupDecision, setDupDecision] = useState(null);
  const [dupDecisionBusy, setDupDecisionBusy] = useState(false);
  const [promoteOpen, setPromoteOpen] = useState(false);
  const [promoteTargetKey, setPromoteTargetKey] = useState(
    () => activeRealClosetKey || activeRealClosetMeta?.closetKey || user?.defaultCloset || ''
  );
  const [promoteScope, setPromoteScope] = useState('personal');
  const [promoteProofMode, setPromoteProofMode] = useState('live_camera');
  const [promoteLiveCamOpen, setPromoteLiveCamOpen] = useState(false);
  const [promoteLiveCapture, setPromoteLiveCapture] = useState(null);
  const [promoteReceiptData, setPromoteReceiptData] = useState('');
  const promoteReceiptInputRef = useRef(null);
  const [promoteOutfitChoice, setPromoteOutfitChoice] = useState(null);
  const [promoting, setPromoting] = useState(false);
  const [careMapOpen, setCareMapOpen] = useState(false);
  const [lifeSheetOpen, setLifeSheetOpen] = useState(false);
  const [resaleKitOpen, setResaleKitOpen] = useState(false);
  const [pickupConfig, setPickupConfig] = useState({ enabled: false, preview: false });
  const [pickupSheetOpen, setPickupSheetOpen] = useState(false);
  const laundryClosetKey = garment.closet_owner || activeRealClosetKey || 'sample';
  const [inLaundryBasket, setInLaundryBasket] = useState(() =>
    loadLaundryBasket(laundryClosetKey).garmentIds.includes(Number(garment.id))
  );
  const [memo, setMemo] = useState(() => initialDisplayMemo);
  const [hasStrap, setHasStrap] = useState(() => Boolean(initialBagSpec.has_strap));
  const [bagCarryStyle, setBagCarryStyle] = useState(
    () => initialBagSpec.bag_carry_style || 'hand_only'
  );
  const editPrice = Math.max(0, Number(String(price).replace(/[^0-9]/g, '')) || 0);
  // The keyed sheet stays mounted when the same garment refreshes. Only a successful
  // save advances this comparison point, including when a second edit follows it.
  const [editBase, setEditBase] = useState(() => ({
    name: name.trim(),
    brand: brand.trim(),
    fabric: effectiveFabric,
    fit,
    size: size.trim(),
    price: editPrice,
    purchase_date: purchaseDate.trim(),
    purchase_store: purchaseStore.trim(),
    product_code: productCode.trim(),
    material_composition: materialComposition.trim(),
    care_tip: careTip.trim(),
    ownership_scope: ownershipScope,
    wishlist_url: wishlistUrl.trim(),
    garment_details: { ...garmentDetails, care_profile: careProfile },
    fit_note: memo.trim(),
    memo: memo.trim(),
    notes: memo.trim(),
    has_strap: hasStrap,
    bag_carry_style: hasStrap ? bagCarryStyle : 'hand_only',
  }));
  const [saving, setSaving] = useState(false);
  const [savePending, setSavePending] = useState(() => Boolean(garment.offlinePending));
  const [deleting, setDeleting] = useState(false);
  const savingRef = useRef(false);
  const deletingRef = useRef(false);
  const photoUploadInputRef = useRef(null);
  const saveIdempotencyKeyRef = useRef('');
  const deleteIdempotencyKeyRef = useRef('');
  const [refiningStudio, setRefiningStudio] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoUnconfirmed, setPhotoUnconfirmed] = useState(false);
  const mountedRef = useRef(true);
  const activeGarmentIdRef = useRef(garment.id);
  const onUpdatedRef = useRef(onUpdated);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    activeGarmentIdRef.current = garment.id;
  }, [garment.id]);
  useEffect(() => {
    onUpdatedRef.current = onUpdated;
  }, [onUpdated]);
  useEffect(() => {
    if (!photoUnconfirmed) return undefined;
    let cancelled = false;
    const startGarmentId = garment.id;
    const startClosetOwner = String(
      garment.closet_owner || activeRealClosetKey || user?.defaultCloset || ''
    ).trim();
    const startAuthContext = captureOfflineAuthContext({ getAuthTokenFn: getStoredToken });
    const reloadGarment = async () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      try {
        const query = startClosetOwner
          ? `closet=${encodeURIComponent(startClosetOwner)}&include_inactive=1`
          : 'include_inactive=1';
        const res = await apiFetch(`/garments?${query}`);
        if (
          cancelled ||
          !mountedRef.current ||
          activeGarmentIdRef.current !== startGarmentId ||
          !isOfflineAuthContextCurrent(startAuthContext) ||
          res?._fromOfflineCache
        ) {
          return;
        }
        const list = Array.isArray(res?.garments) ? res.garments : null;
        if (!list) return;
        const fresh = list.find((item) => Number(item?.id) === Number(startGarmentId));
        if (fresh) {
          onUpdatedRef.current?.(fresh);
        }
        setPhotoUnconfirmed(false);
      } catch (err) {
        const status = Number(err?.status || 0);
        if (!cancelled && (status === 401 || status === 403 || status === 404)) {
          setPhotoUnconfirmed(false);
        }
      }
    };
    window.addEventListener('online', reloadGarment);
    return () => {
      cancelled = true;
      window.removeEventListener('online', reloadGarment);
    };
  }, [photoUnconfirmed, garment.id, garment.closet_owner, activeRealClosetKey, user?.defaultCloset]);

  const updateCareProfile = (buildPatch) => {
    if (isCareLocked) return;
    triggerHaptic('selection');
    // Inferred defaults can change with the fabric before the first care edit.
    if (!storedCareProfile) {
      setEditBase((base) => ({
        ...base, garment_details: { ...base.garment_details, care_profile: careProfile },
      }));
    }
    setCareProfileEdited(true);
    setStoredCareProfile((prev) => {
      const base = prev || careProfile;
      return {
        ...base,
        ...buildPatch(base),
        source: 'user_edited',
      };
    });
  };

  useEffect(() => {
    const cleanCloset = String(laundryClosetKey || '').trim();
    const syncBasket = (ev) => {
      const detail = ev?.detail;
      if (detail?.closetKey && detail.closetKey !== cleanCloset) return;
      if (detail?.memberId && detail.memberId !== getCurrentDeviceMemberId()) return;
      const next = loadLaundryBasket(laundryClosetKey);
      setInLaundryBasket(next.garmentIds.includes(Number(garment.id)));
    };
    window.addEventListener(LAUNDRY_BASKET_EVENT, syncBasket);
    return () => window.removeEventListener(LAUNDRY_BASKET_EVENT, syncBasket);
  }, [garment.id, laundryClosetKey]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    fetchPickupConfig(controller.signal).then((cfg) => {
      if (active) setPickupConfig(cfg);
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, [user?.id, user?.username, user?.role]);

  const isBagItem = initialBagSpec.isBag;
  const hasBackImage = Boolean(garment.back_image_url);
  const hasOriginalFront = Boolean(garment.original_front_url);
  const rawFrontImageUrl = typeof garment.image_url === 'string' ? garment.image_url.trim() : '';
  const hasNoRealPicture =
    !hasOriginalFront &&
    (!rawFrontImageUrl || (!isSampleItem && rawFrontImageUrl.startsWith('/seed/')));

  const handleAddGarmentPhoto = async (file) => {
    if (!file || uploadingPhoto) return;
    if (!guardUserPermission(user, 'closet:write')) return;
    const offlinePhotoMessage = () =>
      tx(
        lang,
        '연결되면 다시 시도해 주세요. 사진은 아직 저장되지 않았어요.',
        'Please try again once connected. Your photo has not been saved yet.'
      );
    const unconfirmedPhotoMessage = () =>
      tx(
        lang,
        '사진이 저장됐는지 확인하지 못했어요. 연결되면 이 옷을 다시 열어 확인해 주세요.',
        'We could not confirm whether your photo was saved. Once connected, please reopen this item to check.'
      );
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      showToast?.(offlinePhotoMessage());
      return;
    }
    const startGarmentId = garment.id;
    const startAuthContext = captureOfflineAuthContext({ getAuthTokenFn: getStoredToken });
    const isSameSessionAndGarment = () =>
      mountedRef.current &&
      activeGarmentIdRef.current === startGarmentId &&
      isOfflineAuthContextCurrent(startAuthContext);
    setUploadingPhoto(true);
    try {
      const dataUrl = await prepareUploadPreview(file, 1280, 0.88);
      if (!isSameSessionAndGarment()) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        showToast?.(offlinePhotoMessage());
        return;
      }
      const saved = await apiFetch(`/garments/${startGarmentId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          image_data: dataUrl,
          cutout_source: 'local',
        }),
      });
      if (!isSameSessionAndGarment()) return;
      if (isOfflineQueuedGarmentResponse(saved)) {
        showToast?.(offlinePhotoMessage());
        return;
      }
      const savedGarment = saved?.garment;
      if (
        !savedGarment ||
        typeof savedGarment !== 'object' ||
        Array.isArray(savedGarment) ||
        !('id' in savedGarment) ||
        !savedGarment.id
      ) {
        setPhotoUnconfirmed(true);
        showToast?.(unconfirmedPhotoMessage());
        return;
      }
      setPhotoUnconfirmed(false);
      onUpdated?.(savedGarment);
      setViewMode('front');
      triggerHaptic('medium');
      showToast?.(tx(lang, '사진을 추가했어요.', 'Photo added.'));
    } catch (err) {
      if (!isSameSessionAndGarment()) return;
      if (err?.message === ONLINE_ONLY_GARMENT_PHOTO_OFFLINE_MESSAGE) {
        showToast?.(offlinePhotoMessage());
        return;
      }
      if (err?.message === AUTH_CONTEXT_CHANGED_MESSAGE) {
        return;
      }
      if (err?.isBackendUnavailable || err?.status === 0) {
        setPhotoUnconfirmed(true);
        showToast?.(unconfirmedPhotoMessage());
        return;
      }
      showToast?.(
        localizeApiMessage(err?.message, lang) ||
          tx(lang, '사진을 저장하지 못했어요.', 'Could not save the photo.')
      );
    } finally {
      if (mountedRef.current) setUploadingPhoto(false);
    }
  };

  const handleReRefineStudioCutout = async () => {
    if (refiningStudio || isFieldLocked('image_url')) return;
    if (!guardUserPermission(user, 'vision:analyze')) return;
    if (!guardUserPermission(user, 'closet:write')) return;

    const sourceUrl = garment.original_front_url || garment.image_url;
    if (!sourceUrl) {
      showToast?.(
        tx(lang, '보정할 의류 사진이 없어요.', 'No garment photo is available to refine.')
      );
      return;
    }

    setRefiningStudio(true);
    triggerHaptic('selection');
    showToast?.(
      tx(
        lang,
        hasOriginalFront
          ? '원본 실사 사진으로 스튜디오 보정을 다시 진행하고 있어요...'
          : 'AI 스튜디오 보정을 다시 진행하고 있어요...',
        hasOriginalFront
          ? 'Re-refining from your original photo in AI Studio...'
          : 'Re-refining garment photo in AI Studio...'
      )
    );

    try {
      const imageDataUrl = await loadGarmentSourceAsDataUrl(sourceUrl);
      if (!imageDataUrl) {
        throw new Error(
          tx(
            lang,
            '원본 의류 사진을 불러오지 못했어요.',
            'Could not load the garment photo for refinement.'
          )
        );
      }

      const refineRes = await apiFetch('/garments/studio-cutout', {
        method: 'POST',
        body: JSON.stringify({
          image_data: imageDataUrl,
          category: garment.category,
          side: 'front',
          color_name: garment.color_name,
          material: garment.fabric,
        }),
      });
      if (!refineRes?.studioImageDataUrl) {
        throw new Error(
          tx(lang, '보정 이미지를 받지 못했어요.', 'Did not receive a refined image.')
        );
      }

      const keyed = await keyStudioWhiteCutout(refineRes.studioImageDataUrl, {
        targetSizePx: 640,
        paddingRatio: 0.09,
      });

      const saved = await apiFetch(`/garments/${garment.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          image_data: keyed.cutoutDataUrl,
          cutout_source: 'ai_studio',
        }),
      });

      if (saved?.garment) {
        onUpdated?.(saved.garment);
      } else {
        onUpdated?.({ ...garment, image_url: keyed.cutoutDataUrl, cutout_source: 'ai_studio' });
      }
      setViewMode('front');
      triggerHaptic('medium');
      showToast?.(
        tx(
          lang,
          '로고와 디테일을 유지해 스튜디오 사진으로 다시 저장했어요.',
          'Photo re-refined and saved with garment details preserved.'
        )
      );
    } catch (err) {
      showToast?.(
        localizeApiMessage(err?.message, lang) ||
          tx(
            lang,
            '스튜디오 보정에 실패했어요. 잠시 후 다시 시도해 주세요.',
            'Studio refinement failed. Please try again.'
          )
      );
    } finally {
      setRefiningStudio(false);
    }
  };

  const activePreviewSrc =
    viewMode === 'back' && hasBackImage
      ? garment.back_image_url
      : viewMode === 'original' && hasOriginalFront
        ? garment.original_front_url
        : garment.image_url;

  const detailTags = formatGarmentDetailsSummary(garmentDetails, category, lang);
  const fitLabel = FIT_OPTIONS.find((o) => o.key === fit);

  const handleCheckDuplicate = async () => {
    if (dupChecking) return;
    setDupChecking(true);
    try {
      const targetRealKey =
        activeRealClosetKey || activeRealClosetMeta?.closetKey || user?.defaultCloset || 'sample';
      const isMember = Boolean(
        user && Number(user.id) > 0 && !user.isSampleDemo && !isSiteDemoUser(user)
      );
      const res = await apiFetch('/shopping/analyze', {
        method: 'POST',
        body: JSON.stringify({
          closet_owner: targetRealKey,
          save_history: isMember,
          candidate_name: name.trim() || garment.name,
          category,
          subcategory: garment.subcategory || '',
          color_name: garment.color_name || '',
          color_hex: garment.color_hex || '',
          price: Math.max(0, Number(String(price).replace(/[^0-9]/g, '')) || 0),
          image_url: garment.image_url,
        }),
      });
      setDupAnalysis(res?.analysis || null);
      setDupCheckId(res?.checkId ?? null);
      setDupDecision(null);
      triggerHaptic('selection');
    } catch (err) {
      showToast?.(
        localizeApiMessage(err?.message, lang) ||
          tx(lang, '중복 확인을 완료하지 못했어요.', 'Could not check duplicates.')
      );
    } finally {
      setDupChecking(false);
    }
  };

  const handleDupDecision = async (decision) => {
    if (dupDecisionBusy) return;
    setDupDecisionBusy(true);
    try {
      if (dupCheckId) {
        await apiFetch('/shopping/decision', {
          method: 'POST',
          body: JSON.stringify({
            checkId: dupCheckId,
            decision,
          }),
        });
      }
      setDupDecision(decision);
      triggerHaptic('medium');
      if (decision === 'skip') {
        showToast?.(
          tx(
            lang,
            '패스로 기록했어요. 중복 구매를 막았네요!',
            'Marked as skipped. Good call avoiding a duplicate!'
          )
        );
      } else {
        if (realClosets.length > 0) {
          setPromoteOpen(true);
        }
        showToast?.(
          tx(
            lang,
            '구매 결정으로 기록했어요. 아래에서 옷장으로 바로 옮길 수 있어요.',
            'Recorded as buying. You can move it to your closet below.'
          )
        );
      }
    } catch (err) {
      showToast?.(
        localizeApiMessage(err?.message, lang) ||
          tx(lang, '결정을 저장하지 못했어요.', 'Could not save decision.')
      );
    } finally {
      setDupDecisionBusy(false);
    }
  };

  const handlePromoteReceiptFile = async (file) => {
    if (!file) return;
    setPromoteReceiptData('');
    try {
      setPromoteReceiptData(await prepareUploadPreview(file, 1440, 0.86));
      triggerHaptic('selection');
    } catch {
      showToast?.(tx(lang, '영수증 이미지를 읽지 못했어요.', 'Could not read receipt photo.'));
    }
  };

  const hasPromoteOwnershipProof =
    promoteProofMode === 'live_camera'
      ? Boolean(promoteLiveCapture?.captureProofToken)
      : Boolean(promoteReceiptData);

  const handlePromoteToCloset = async (outfitsToo) => {
    if (promoting || !promoteTargetKey) return;
    if (!hasPromoteOwnershipProof) {
      showToast?.(
        promoteProofMode === 'live_camera'
          ? tx(
              lang,
              '옷장으로 옮기려면 라이브 카메라로 실물을 1회 촬영해 주세요.',
              'Take one live camera photo to move this item to your closet.'
            )
          : tx(
              lang,
              '옷장으로 옮기려면 구매 영수증 사진을 첨부해 주세요.',
              'Attach a purchase receipt photo to move this item to your closet.'
            )
      );
      return;
    }
    setPromoting(true);
    try {
      const trimmedPurchaseDate = purchaseDate.trim();
      const payload = {
        targetClosetKey: promoteTargetKey,
        ownershipScope: promoteScope,
        purchaseStore: purchaseStore.trim(),
      };
      if (trimmedPurchaseDate && trimmedPurchaseDate !== String(garment.purchase_date || '').trim()) {
        payload.purchaseDate = trimmedPurchaseDate;
      }
      if (promoteProofMode === 'live_camera' && promoteLiveCapture) {
        payload.captureProofToken = promoteLiveCapture.captureProofToken;
        payload.originalFrontData = promoteLiveCapture.frameADataUrl;
      } else if (promoteProofMode === 'receipt' && promoteReceiptData) {
        payload.receiptImageData = promoteReceiptData;
      }
      if (typeof outfitsToo === 'boolean') {
        payload.outfitsToo = outfitsToo;
      }
      const res = await promoteWishlistGarmentApi(Number(garment.id), payload);
      setPromoteOutfitChoice(null);
      triggerHaptic('medium');
      if (res.xpAward) onXpAwarded?.(res.xpAward);
      onPromotedToCloset?.(res.garment, promoteTargetKey);
      onClose?.();
      showToast?.(
        promoteProofMode === 'live_camera'
          ? tx(
              lang,
              '실물 촬영 확인과 함께 내 옷장으로 옮겼어요. 매직 등급이 적용됩니다.',
              'Moved to your closet with live ownership proof. Magic grade unlocked.'
            )
          : tx(
              lang,
              '구매 영수증으로 옷장에 옮겼어요. 환불 자동 연동 전까지는 라이브 실물 인증을 권장해요.',
              'Moved to your closet with receipt. Live verification is recommended since refunds are not synced yet.'
            )
      );
    } catch (err) {
      if (err?.status === 409 && err?.data?.code === 'OUTFIT_MOVE_CHOICE_NEEDED') {
        const titles = Array.isArray(err.data.outfitTitles)
          ? err.data.outfitTitles.map((t) => String(t ?? '').trim())
          : [];
        const count = Math.max(
          titles.length,
          Number.isFinite(Number(err.data.outfitCount)) ? Number(err.data.outfitCount) : 0
        );
        const privateItemCount = Number.isFinite(Number(err.data.privateItemCount))
          ? Math.max(0, Math.floor(Number(err.data.privateItemCount)))
          : 0;
        setPromoteOutfitChoice({ count, titles, privateItemCount });
        triggerHaptic('selection');
        return;
      }
      if (
        err?.data?.code === 'POSSESSION_PROOF_REPLAYED' ||
        err?.data?.code === 'POSSESSION_PROOF_INVALID' ||
        err?.data?.code === 'OWNERSHIP_PROOF_REQUIRED'
      ) {
        setPromoteOutfitChoice(null);
      }
      showToast?.(
        localizeApiMessage(err?.message, lang) ||
          tx(lang, '옷장으로 옮기지 못했어요.', 'Failed to move item to closet.')
      );
    } finally {
      setPromoting(false);
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!guardUserPermission(user, 'btn:closet:edit_delete')) return;
    if (savingRef.current || deletingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    const idempotencyKey = saveIdempotencyKeyRef.current || generateClientMutationId();
    saveIdempotencyKeyRef.current = idempotencyKey;
    try {
      const resolvedMemo = memo.trim();

      const isNameLocked = isFieldLocked('name');
      const isBrandLocked = isFieldLocked('brand');
      const isCategoryLocked = isFieldLocked('category');
      const isFabricLocked = isFieldLocked('fabric');
      const isFitLocked = isFieldLocked('fit');
      const isSizeLocked = isFieldLocked('size');
      const isProductCodeLocked = isFieldLocked('product_code');
      const isCompositionLocked = isFieldLocked('material_composition');
      const isCareTipLocked = isFieldLocked('care_tip');
      const isDetailsLocked = isFieldLocked('garment_details');
      const isBagLocked = isFieldLocked('has_strap') && isFieldLocked('bag_carry_style');

      const catOpt = categoryOptions.find(
        (opt) => opt.key.toLowerCase() === String(category || '').trim().toLowerCase()
      );
      const shouldSendCategory =
        !isCategoryLocked &&
        categoryChanged &&
        Boolean(catOpt) &&
        catOpt.key.toLowerCase() !== initialCategoryLower;
      const resolvedName = name.trim() || editBase.name;
      const resolvedBrand = brand.trim();

      const draft = {
        ...(!isNameLocked ? { name: resolvedName } : {}),
        ...(!isBrandLocked ? { brand: resolvedBrand } : {}),
        ...(shouldSendCategory
          ? {
              category: catOpt.key,
              ...(catOpt.defaultSubcategory ? { subcategory: catOpt.defaultSubcategory } : {}),
            }
          : {}),
        ...(!isFabricLocked ? { fabric: effectiveFabric } : {}),
        ...(!isFitLocked ? { fit } : {}),
        ...(!isSizeLocked ? { size: size.trim() } : {}),
        price: editPrice,
        purchase_date: purchaseDate.trim(),
        purchase_store: purchaseStore.trim(),
        ...(!isProductCodeLocked ? { product_code: productCode.trim() } : {}),
        ...(!isCompositionLocked ? { material_composition: materialComposition.trim() } : {}),
        ...(!isCareTipLocked ? { care_tip: careTip.trim() } : {}),
        ownership_scope: ownershipScope,
        wishlist_url: wishlistUrl.trim(),
        ...(!isDetailsLocked
          ? {
              garment_details: {
                ...(garmentDetails && typeof garmentDetails === 'object' ? garmentDetails : {}),
                care_profile: editBase.garment_details.care_profile,
                ...(careProfileEdited && storedCareProfile && !isCareLocked
                  ? { care_profile: storedCareProfile }
                  : {}),
              },
            }
          : {}),
        fit_note: resolvedMemo,
        memo: resolvedMemo,
        notes: resolvedMemo,
        ...(isBagItem && !isBagLocked
          ? {
              ...(!isFieldLocked('has_strap') ? { has_strap: hasStrap } : {}),
              ...(!isFieldLocked('bag_carry_style')
                ? { bag_carry_style: hasStrap ? bagCarryStyle : 'hand_only' }
                : {}),
            }
          : {}),
      };

      const payload = buildGarmentEditPatch(editBase, draft);
      const changed = Object.keys(payload).length > 0;
      const res = changed ? await apiFetch(`/garments/${garment.id}`, {
        method: 'PATCH',
        headers: { 'X-Idempotency-Key': idempotencyKey },
        body: JSON.stringify(payload),
      }) : null;
      saveIdempotencyKeyRef.current = '';
      triggerHaptic('selection');
      if (changed) {
        setEditBase({ ...editBase, ...draft });
        if (shouldSendCategory) setSavedCategory(catOpt.key);
      }
      const fallback = {
        ...garment,
        ...payload,
        ...(payload.garment_details
          ? { garment_details: mergeGarmentDetails(garment.garment_details, payload.garment_details) }
          : {}),
      };
      const tellWaiting = () =>
        showToast?.(
          tx(
            lang,
            '연결을 기다리고 있어요. 인터넷에 연결되면 변경 내용이 저장돼요.',
            'Waiting for a connection. Changes will be saved once you are back online.'
          )
        );
      if (isOfflineQueuedGarmentResponse(res)) {
        setSavePending(true);
        onUpdated?.(res?.garment || { ...fallback, offlinePending: true });
        tellWaiting();
        return;
      }
      // Nothing new to send, and the earlier edit is still in the queue.
      if (!changed && savePending) {
        tellWaiting();
        return;
      }
      setSavePending(false);
      if (changed) onUpdated?.(res?.garment || { ...fallback, offlinePending: false });
      showToast?.(
        hasAnyLockedField
          ? tx(lang, '개인 메모와 구매 정보를 저장했어요.', 'Personal notes and purchase details saved.')
          : tx(lang, '아이템 정보가 저장되었습니다.', 'Item details saved.')
      );
    } catch (err) {
      if (isDefiniteClientRefusal(err)) {
        saveIdempotencyKeyRef.current = '';
      }
      showToast?.(
        localizeApiMessage(err?.message, lang) ||
          tx(lang, '저장에 실패했습니다.', 'Failed to save changes.')
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!guardUserPermission(user, 'btn:closet:edit_delete')) return;
    if (deletingRef.current || savingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    const idempotencyKey = deleteIdempotencyKeyRef.current || generateClientMutationId();
    deleteIdempotencyKeyRef.current = idempotencyKey;
    try {
      await apiFetch(`/garments/${garment.id}`, {
        method: 'DELETE',
        headers: { 'X-Idempotency-Key': idempotencyKey },
      });
      deleteIdempotencyKeyRef.current = '';
      triggerHaptic('medium');
      onDeleted?.(garment.id, isWishlistItem);
      onClose?.();
      showToast?.(tx(lang, '아이템이 삭제되었습니다.', 'Item deleted.'));
    } catch (err) {
      if (isDefiniteClientRefusal(err)) {
        deleteIdempotencyKeyRef.current = '';
      }
      showToast?.(
        localizeApiMessage(err?.message, lang) ||
          tx(lang, '삭제에 실패했습니다.', 'Failed to delete item.')
      );
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  };

  const wearUnresolved = !isWishlistItem && isGarmentWearCountUnresolved(garment);
  const wearCount = Math.max(0, Number(garment.wear_count || 0));
  const purchasePrice = Number(garment.price || garment.purchase_price || 0);
  const itemCpw = costPerWear(purchasePrice, wearCount);
  const cpwText =
    purchasePrice > 0
      ? wearUnresolved
        ? '–'
        : itemCpw !== null
          ? `₩${itemCpw.toLocaleString('ko-KR')}`
          : '—'
      : Array.isArray(garment.seasons) && garment.seasons.length > 0
        ? garment.seasons.map((s) => localizeSeason(s, lang)).join('·')
        : tx(lang, '사계절', 'All-Season');

  return (
    <div className="hig-item-detail-body">
      {/* Interactive Tilt-Responsive Zoomed Garment View + Front/Back Switcher */}
      <div className="hig-detail-25d-squircle">
        <GarmentObject25D
          stageId={CARBON_DOM_CONTRACT.itemDetailTiltStageId}
          src={activePreviewSrc}
          item={garment}
          alt={initialDisplayName}
          interactive
          maxTiltDeg={13}
          padding="11%"
        />
        {garment.color_hex && (
          <div className="hig-detail-color-chip tabular-nums">
            <span
              className="hig-detail-color-dot"
              style={{ backgroundColor: garment.color_hex }}
            />
            <span>{localizeColorName(garment.color_name, lang) || garment.color_hex}</span>
          </div>
        )}

        {(hasBackImage || hasOriginalFront) && (
          <div className="hig-detail-side-switcher" role="tablist" aria-label={tx(lang, '사진 면 전환', 'Switch garment view')}>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'front'}
              className={`hig-reg-seg-btn ${viewMode === 'front' ? 'active' : ''}`}
              onClick={() => setViewMode('front')}
            >
              {tx(lang, '앞면', 'Front')}
            </button>
            {hasBackImage && (
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'back'}
                className={`hig-reg-seg-btn ${viewMode === 'back' ? 'active' : ''}`}
                onClick={() => setViewMode('back')}
              >
                {tx(lang, '뒷면', 'Back')}
              </button>
            )}
            {hasOriginalFront && (
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'original'}
                className={`hig-reg-seg-btn ${viewMode === 'original' ? 'active' : ''}`}
                onClick={() => setViewMode('original')}
              >
                {tx(lang, '실사', 'My Photo')}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Monochrome Editorial Readout Strip (tabular-nums) */}
      <div className="hig-detail-kpi-strip tabular-nums">
        <div className="hig-detail-kpi-cell">
          <span className="hig-detail-kpi-label">
            {isWishlistItem
              ? tx(lang, '상태', 'STATUS')
              : wearUnresolved
                ? tx(lang, '착용 횟수 (확인 전)', 'WEARS (UNCHECKED)')
                : tx(lang, '착용 횟수', 'WEARS')}
          </span>
          <span
            className="hig-detail-kpi-value"
            aria-label={
              wearUnresolved
                ? tx(lang, '착용 횟수 확인 전', 'Wear count not checked yet')
                : undefined
            }
          >
            {isWishlistItem
              ? tx(lang, '구매 예정', 'Wishlist')
              : wearUnresolved
                ? '–'
                : tx(lang, `${wearCount}회`, `${wearCount}×`)}
          </span>
        </div>
        <div className="hig-detail-kpi-cell">
          <span className="hig-detail-kpi-label">
            {isWishlistItem
              ? tx(lang, '예상 가격', 'EST. PRICE')
              : purchasePrice > 0
                ? wearUnresolved
                  ? tx(lang, '1회 착용가 (확인 전)', 'COST / WEAR (UNCHECKED)')
                  : tx(lang, '1회 착용가', 'COST / WEAR')
                : tx(lang, '시즌', 'SEASON')}
          </span>
          <span
            className="hig-detail-kpi-value"
            aria-label={
              purchasePrice > 0 && wearUnresolved
                ? tx(lang, '1회 착용가 확인 전', 'Cost per wear not checked yet')
                : undefined
            }
          >
            {isWishlistItem
              ? purchasePrice > 0
                ? `₩${purchasePrice.toLocaleString('ko-KR')}`
                : '-'
              : cpwText}
          </span>
        </div>
        <div className="hig-detail-kpi-cell">
          <span className="hig-detail-kpi-label">
            {tx(lang, '소재', 'MATERIAL')}
          </span>
          <span className="hig-detail-kpi-value">
            {localizeMaterialLabel(effectiveFabric, lang)}
          </span>
        </div>
      </div>

      {/* Garment Life Entry ("이 옷의 시작과 끝") - owned items only */}
      {!isWishlistItem && (
        <button
          type="button"
          data-open-garment-life-btn="true"
          onClick={() => {
            triggerHaptic('selection');
            setLifeSheetOpen(true);
          }}
          style={{
            width: '100%',
            minHeight: 52,
            padding: '10px 14px',
            borderRadius: 'var(--radius-md, 14px)',
            border: '1px solid var(--card-border)',
            background: 'var(--bg-surface)',
            color: 'var(--ink-primary)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            textAlign: 'left',
            cursor: 'pointer',
            touchAction: 'manipulation',
          }}
        >
          <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
            <span style={{ fontSize: 14, fontWeight: 700, letterSpacing: '-0.015em' }}>
              {tx(lang, '이 옷의 시작과 끝', 'Garment Life')}
            </span>
            <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
              {tx(
                lang,
                '구매 · 착용 · 세탁 · 수선 · 넘겨주기',
                'Purchase · Wear · Wash · Repair · Hand-over'
              )}
            </span>
          </span>
          <ChevronRight size={18} aria-hidden="true" style={{ flexShrink: 0, color: 'var(--ink-muted)' }} />
        </button>
      )}

      {/* Variant A Inventory Rarity & Live Physical Possession Verification */}
      {!isWishlistItem && (
        <div
          className="acq-panel"
          data-item-detail-rarity-panel="true"
          style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span className={`inv-rarity-pill ${rarity.isUnidentified && rarity.tier === 'normal' ? 'inv-grade-unidentified' : rarity.tokens.cssClass}`}>
                <ShieldCheck size={12} aria-hidden="true" />
                <span>
                  {lang === 'en' ? rarity.tokens.labelEn : rarity.tokens.labelKo}
                  {rarity.isUnidentified ? (lang === 'en' ? ' · Unidentified' : ' · 미감정') : ''}
                </span>
              </span>
              {editedAuthLabel ? (
                <span className="inv-rarity-edited-note" data-auth-edited-note="true">
                  {editedAuthLabel}
                </span>
              ) : null}
            </div>
            {isPossessionVerified ? (
              <span style={{ fontSize: '0.75rem', opacity: 0.72 }}>
                {tx(lang, '실물 소유 확인 완료', 'Physical ownership verified')}
              </span>
            ) : isSampleItem ? null : (
              <button
                type="button"
                disabled={verifyingPossession}
                data-verify-possession-btn="true"
                onClick={() => {
                  triggerHaptic('selection');
                  setLiveVerifyOpen(true);
                }}
                style={{
                  height: 34,
                  padding: '0 12px',
                  borderRadius: 9999,
                  border: '1px solid var(--rarity-magic-border)',
                  background: 'var(--rarity-magic-pill-bg)',
                  color: 'var(--rarity-magic-text)',
                  fontSize: '0.75rem',
                  fontWeight: 660,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  cursor: 'pointer',
                }}
              >
                {verifyingPossession ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <Camera size={13} />
                )}
                <span>{tx(lang, '라이브 실물 인증 (+40 XP)', 'Verify Live (+40 XP)')}</span>
              </button>
            )}
          </div>
          {!isPossessionVerified && !isSampleItem && (
            <p style={{ margin: 0, fontSize: '0.75rem', lineHeight: 1.45, opacity: 0.72 }} data-ownership-proof-note="true">
              {garment.ownership_proof_method === 'receipt'
                ? tx(
                    lang,
                    '영수증으로 등록된 아이템입니다(구매 후 환불 여부 미연동). 라이브 카메라로 실물을 1회 촬영하면 사파이어 실물 인증(매직) 등급과 경험치가 적용됩니다.',
                    'Registered with a purchase receipt (post-purchase refunds are not synced yet). Capture once via live camera to unlock the sapphire Magic grade and Atelier XP.'
                  )
                : tx(
                    lang,
                    '라이브 카메라로 옷 실물을 한 번 촬영하면 사파이어 실물 인증(매직) 테두리와 경험치가 적용됩니다.',
                    'Capture the garment once via live camera to unlock the sapphire Magic border and earn Atelier XP.'
                  )}
            </p>
          )}
          {garment.custom_rune_note && (
            <div
              style={{
                padding: '7px 10px',
                borderRadius: 10,
                border: '1px solid var(--rarity-unique-border)',
                background: 'var(--rarity-unique-pill-bg)',
                color: 'var(--rarity-unique-text)',
                fontSize: '0.75rem',
                fontWeight: 600,
              }}
              data-garment-rune-note="true"
            >
              “{garment.custom_rune_note}”
            </div>
          )}
          {canUseAuthenticityGuard && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, paddingTop: 6, borderTop: '1px solid var(--ag-border, rgba(255,255,255,0.1))' }}>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <span style={{ fontSize: '0.75rem', opacity: 0.78 }}>
                  {authenticityAction?.description ?? tx(lang, '글로벌·국내 제휴 정가품 검사', 'Global & Domestic Authenticity Guard')}
                </span>
                {authenticityAction?.recheckNotes && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      setAuthCertOpen(true);
                    }}
                    style={{
                      display: 'block',
                      width: '100%',
                      marginTop: 2,
                      padding: 0,
                      border: 'none',
                      background: 'none',
                      color: 'inherit',
                      font: 'inherit',
                      fontSize: '0.72rem',
                      opacity: 0.85,
                      textAlign: 'left',
                      whiteSpace: 'normal',
                      cursor: 'pointer',
                    }}
                  >
                    <span
                      data-auth-recheck-notes="true"
                      style={{
                        display: '-webkit-box',
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: 'vertical',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        overflowWrap: 'anywhere',
                        lineHeight: 1.38,
                      }}
                    >
                      {authenticityAction.recheckNotes}
                    </span>
                  </button>
                )}
              </div>
              {authenticityAction ? (
                <div style={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, flexShrink: 0 }}>
                  <button
                    type="button"
                    data-open-auth-certificate-btn="true"
                    onClick={() => {
                      triggerHaptic('selection');
                      setAuthCertOpen(true);
                    }}
                    style={{
                      height: 32,
                      padding: '0 12px',
                      borderRadius: 9999,
                      border: '1px solid var(--rarity-unique-border)',
                      background: 'var(--rarity-unique-pill-bg)',
                      color: 'var(--rarity-unique-text)',
                      fontSize: '0.75rem',
                      fontWeight: 660,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      cursor: 'pointer',
                    }}
                  >
                    <ShieldCheck size={13} aria-hidden="true" />
                    <span>{authenticityAction.label}</span>
                  </button>
                  {authenticityAction.canReapply && (
                    <button
                      type="button"
                      data-reapply-authenticity-btn="true"
                      onClick={() => {
                        triggerHaptic('selection');
                        setAuthGuardOpen(true);
                      }}
                      style={{
                        height: 32,
                        padding: '0 12px',
                        borderRadius: 9999,
                        border: '1px solid var(--rarity-unique-border)',
                        background: 'var(--rarity-unique-pill-bg)',
                        color: 'var(--rarity-unique-text)',
                        fontSize: '0.75rem',
                        fontWeight: 660,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        cursor: 'pointer',
                      }}
                    >
                      <ShieldCheck size={13} aria-hidden="true" />
                      <span>{tx(lang, '다시 인증 신청', 'Apply again')}</span>
                    </button>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  data-open-authenticity-guard-btn="true"
                  onClick={() => {
                    triggerHaptic('selection');
                    setAuthGuardOpen(true);
                  }}
                  style={{
                    height: 32,
                    padding: '0 12px',
                    borderRadius: 9999,
                    border: '1px solid var(--rarity-unique-border)',
                    background: 'var(--rarity-unique-pill-bg)',
                    color: 'var(--rarity-unique-text)',
                    fontSize: '0.75rem',
                    fontWeight: 660,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    cursor: 'pointer',
                  }}
                >
                  <ShieldCheck size={13} aria-hidden="true" />
                  <span>{tx(lang, '정가품 검사 신청', 'Authenticate')}</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {authGuardOpen && (
        <AuthenticityGuardModal
          open={authGuardOpen}
          garment={garment}
          lang={lang}
          onClose={() => setAuthGuardOpen(false)}
          onSubmitted={(submission) => {
            const isRecheck =
              Boolean(submission.isRecheck) ||
              String(garment.authenticity_status || '').trim().toLowerCase() === 'authentic';
            if (isRecheck && submission.status !== 'authentic' && submission.status !== 'counterfeit') {
              const isRejected =
                submission.status === 'cancelled' || submission.status === 'inconclusive';
              onUpdated?.({
                ...garment,
                authenticity_recheck_status: submission.status,
                authenticity_recheck_notes: isRejected ? (submission.verdictNotes || null) : null,
              });
            } else if (isRecheck && submission.status === 'authentic') {
              onUpdated?.({
                ...garment,
                authenticity_status: 'authentic',
                authenticity_partner: submission.partnerId,
                authenticity_submission_id: submission.id,
                authenticity_verified_at: submission.completedAt ?? garment.authenticity_verified_at,
                authenticity_edited: Boolean(submission.garmentEdited),
                authenticity_edited_at: submission.garmentEdited
                  ? (submission.garmentEditedAt ?? null)
                  : null,
                authenticity_recheck_status: null,
                authenticity_recheck_notes: null,
              });
            } else {
              onUpdated?.({
                ...garment,
                authenticity_status: submission.status === 'cancelled' ? 'unverified' : submission.status,
                authenticity_partner: submission.status === 'cancelled' ? null : submission.partnerId,
                authenticity_submission_id: submission.status === 'cancelled' ? null : submission.id,
                authenticity_edited: false,
                authenticity_edited_at: null,
                authenticity_recheck_status: null,
                authenticity_recheck_notes: null,
                possession_verified: true,
              });
            }
            setAuthCertOpen(true);
          }}
        />
      )}

      {authCertOpen && (
        <AuthenticityCertificateSheet
          open={authCertOpen}
          garment={garment}
          lang={lang}
          onClose={() => setAuthCertOpen(false)}
          onResubmit={() => {
            setAuthCertOpen(false);
            setAuthGuardOpen(true);
          }}
          onVerdictApplied={({
            submission,
            promotedRarity,
            xpAward,
            authenticityEdited,
            authenticityEditedAt,
          }) => {
            const isRecheck = Boolean(submission.isRecheck);
            if (isRecheck && submission.status !== 'authentic' && submission.status !== 'counterfeit') {
              const isRejected =
                submission.status === 'cancelled' || submission.status === 'inconclusive';
              onUpdated?.({
                ...garment,
                authenticity_recheck_status: submission.status,
                authenticity_recheck_notes: isRejected ? (submission.verdictNotes || null) : null,
              });
              if (xpAward) onXpAwarded?.(xpAward);
              return;
            }
            const nextStatus =
              submission.status === 'cancelled' ? 'unverified' : submission.status;
            const nextEdited =
              nextStatus === 'authentic'
                ? typeof authenticityEdited === 'boolean'
                  ? authenticityEdited
                  : Boolean(garment.authenticity_edited)
                : false;
            const nextEditedAt =
              nextStatus === 'authentic' && nextEdited
                ? authenticityEditedAt !== undefined
                  ? authenticityEditedAt
                  : (garment.authenticity_edited_at ?? null)
                : null;
            onUpdated?.({
              ...garment,
              authenticity_status: nextStatus,
              authenticity_partner: submission.status === 'cancelled' ? null : submission.partnerId,
              authenticity_submission_id: submission.status === 'cancelled' ? null : submission.id,
              authenticity_verified_at:
                submission.status === 'authentic'
                  ? submission.completedAt
                  : garment.authenticity_verified_at,
              authenticity_edited: nextEdited,
              authenticity_edited_at: nextEditedAt,
              authenticity_recheck_status: null,
              authenticity_recheck_notes: null,
              inventory_grade: promotedRarity?.tier || garment.inventory_grade,
              rarity: promotedRarity || garment.rarity,
            });
            if (xpAward) onXpAwarded?.(xpAward);
          }}
          onInscriptionSaved={(note) => {
            onUpdated?.({
              ...garment,
              custom_rune_note: note,
            });
          }}
        />
      )}

      <LivePossessionCamera
        open={liveVerifyOpen}
        purpose="possession_verify"
        garmentId={garment.id}
        lang={lang}
        title={tx(lang, '실물 소유 라이브 인증', 'Live Physical Verification')}
        onCaptured={async (capture) => {
          setLiveVerifyOpen(false);
          setVerifyingPossession(true);
          try {
            const res = await verifyGarmentPossession(garment.id, capture.captureProofToken);
            if (res?.ok && res.garment) {
              triggerHaptic('medium');
              onUpdated?.({ ...res.garment, rarity: res.rarity });
              if (res.xpAward) onXpAwarded?.(res.xpAward);
              if (res.progression) onProgressionUpdated?.(res.progression);
              showToast?.(
                tx(
                  lang,
                  '실물 인증이 완료되어 매직(사파이어) 등급이 적용되었어요.',
                  'Physical possession verified — Magic grade unlocked.'
                )
              );
            } else {
              showToast?.(
                res?.error ||
                  tx(lang, '실물 인증을 완료하지 못했어요.', 'Could not verify physical possession.')
              );
            }
          } catch (err) {
            showToast?.(
              localizeApiMessage(err?.message, lang) ||
                tx(lang, '실물 인증 중 오류가 발생했어요.', 'Verification failed. Please retry.')
            );
          } finally {
            setVerifyingPossession(false);
          }
        }}
        onClose={() => setLiveVerifyOpen(false)}
      />

      {/* Official Acquisition Badge & Locked Measurement Chart (cm) */}
      {(isOfficialLocked || officialMeasurementEntries.length > 0 || garment.barcode) && (
        <div className="acq-panel" data-item-detail-official-panel="true">
          <div className="acq-mode-row">
            <span className="acq-locked-badge" data-item-detail-locked-badge="true">
              {isOfficialLocked ? (
                <Lock size={11} aria-hidden="true" />
              ) : (
                <ShieldCheck size={11} aria-hidden="true" />
              )}
              <span>
                {isOfficialLocked
                  ? tx(lang, '공식 정보 잠금', 'Official info locked')
                  : tx(lang, '공식 실측 정보', 'Official specs')}
              </span>
            </span>
            <span className="acq-mode-pill">{acquisitionBadgeText}</span>
          </div>

          {(garment.product_code || garment.barcode) && (
            <div className="acq-spec-cell">
              <span className="acq-spec-label">
                {tx(lang, '품번 / 바코드', 'Style code / Barcode')}
              </span>
              <span className="acq-spec-val tabular-nums">
                {[garment.product_code, garment.barcode].filter(Boolean).join(' / ')}
              </span>
            </div>
          )}

          {officialMeasurementEntries.length > 0 && (
            <div data-item-detail-measurements="true" className="space-y-1.5">
              <div className="acq-mode-row">
                <span className="acq-panel-title" style={{ fontSize: 13 }}>
                  <Ruler size={14} aria-hidden="true" />
                  <span>{tx(lang, '공식 실측 치수', 'Official Measurements')}</span>
                </span>
                {garment.size && <span className="acq-mode-pill">{garment.size}</span>}
              </div>
              <div className="acq-measure-grid">
                {officialMeasurementEntries.map((entry) => (
                  <div key={entry.key} className="acq-measure-item">
                    <span className="acq-spec-label">{entry.label}</span>
                    <span className="acq-spec-val tabular-nums">
                      {entry.value} {entry.unit}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Unboxed Spec Summary Line (Fit + Wearing Details + Official/Wishlist Link) */}
      {(fitLabel || detailTags.length > 0 || garment.official_source_url || garment.wishlist_url) && (
        <div className="hig-detail-spec-strip">
          <div className="hig-detail-spec-text">
            {[
              fitLabel ? tx(lang, `${fitLabel.ko} 핏`, `${fitLabel.en} Fit`) : '',
              ...detailTags,
              materialComposition,
            ]
              .filter(Boolean)
              .join(' · ')}
          </div>
          {(garment.wishlist_url || garment.official_source_url) && (
            <a
              href={garment.wishlist_url || garment.official_source_url}
              target="_blank"
              rel="noopener noreferrer"
              className="hig-web-source-link"
            >
              <span>
                {garment.wishlist_url
                  ? tx(lang, '상품 페이지', 'Product Link')
                  : tx(lang, '공식 페이지', 'Official Page')}
              </span>
              <ExternalLink size={11} />
            </a>
          )}
        </div>
      )}

      {/* Primary Action: Try in Outfits */}
      <button
        id={CARBON_DOM_CONTRACT.itemDetailTryOutfitBtnId}
        type="button"
        className="hig-primary-cta-btn"
        onClick={() => {
          triggerHaptic('medium');
          onTryInOutfits?.(garment);
        }}
      >
        <Layers size={18} />
        <span>
          {isWishlistItem
            ? tx(lang, '내 옷과 맞춰보기', 'Try with my clothes')
            : tx(lang, '코디 스튜디오에서 입어보기', 'Try in Outfits')}
        </span>
      </button>

      {hasNoRealPicture && (
        <>
          <input
            ref={photoUploadInputRef}
            type="file"
            accept="image/*"
            hidden
            data-item-add-photo-input="true"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void handleAddGarmentPhoto(f);
            }}
          />
          <button
            type="button"
            className="sc-secondary-pill"
            data-item-add-photo-btn="true"
            disabled={uploadingPhoto}
            style={{ width: '100%', justifyContent: 'center', marginTop: 8 }}
            onClick={() => photoUploadInputRef.current?.click()}
          >
            {uploadingPhoto ? (
              <Loader2 size={15} className="animate-spin" aria-hidden="true" />
            ) : (
              <Camera size={15} aria-hidden="true" />
            )}
            <span>
              {uploadingPhoto
                ? tx(lang, '사진 저장 중...', 'Saving photo...')
                : tx(lang, '사진 추가', 'Add Photo')}
            </span>
          </button>
        </>
      )}

      {!isWishlistItem && !isOfficialLocked && !hasNoRealPicture && (
        <button
          type="button"
          className="sc-secondary-pill"
          data-item-studio-refine-btn="true"
          disabled={refiningStudio}
          style={{ width: '100%', justifyContent: 'center', marginTop: 8 }}
          onClick={() => void handleReRefineStudioCutout()}
        >
          {refiningStudio ? (
            <Loader2 size={15} className="animate-spin" aria-hidden="true" />
          ) : (
            <Sparkles size={15} aria-hidden="true" />
          )}
          <span>
            {refiningStudio
              ? tx(lang, '스튜디오 보정 중...', 'Refining in Studio...')
              : hasOriginalFront
                ? tx(lang, '원본 실사 사진 다시 보정', 'Re-refine Original Photo')
                : tx(lang, 'AI 스튜디오 다시 보정', 'Re-refine with AI Studio')}
          </span>
        </button>
      )}

      {!isWishlistItem && (
        <button
          type="button"
          className="sc-secondary-pill"
          data-item-resale-kit-btn="true"
          style={{ width: '100%', justifyContent: 'center' }}
          onClick={() => {
            triggerHaptic('selection');
            setResaleKitOpen(true);
          }}
        >
          <Tag size={15} aria-hidden="true" />
          <span>{tx(lang, '중고 판매 키트 · OOTD 카드', 'Resale Kit · OOTD Card')}</span>
        </button>
      )}

      {!isWishlistItem && (pickupConfig.enabled || pickupConfig.preview) && (
        <button
          type="button"
          className="sc-secondary-pill"
          data-item-pickup-request-btn="true"
          style={{ width: '100%', justifyContent: 'center', minHeight: 44 }}
          onClick={() => {
            triggerHaptic('selection');
            setPickupSheetOpen(true);
          }}
        >
          <Truck size={15} aria-hidden="true" />
          <span>{tx(lang, '방문수거 신청', 'Doorstep pickup')}</span>
        </button>
      )}

      {/* Wishlist Dedicated Actions: Duplicate Check + Promote to Real Closet */}
      {isWishlistItem && (
        <div className="sc-sheet-stack">
          <div className="sc-btn-row-2">
            <button
              type="button"
              disabled={dupChecking}
              className="sc-secondary-pill"
              data-wish-dup-check-btn="true"
              onClick={() => void handleCheckDuplicate()}
            >
              {dupChecking ? <Loader2 size={15} className="animate-spin" /> : <SearchCheck size={15} />}
              <span>{tx(lang, '중복 확인', 'Check duplicates')}</span>
            </button>
            <button
              type="button"
              className="sc-secondary-pill"
              data-wish-promote-toggle-btn="true"
              onClick={() => {
                triggerHaptic('selection');
                setPromoteOpen((prev) => !prev);
              }}
            >
              <ShoppingBag size={15} />
              <span>{tx(lang, '구매 완료 · 옮기기', 'Bought · Move')}</span>
            </button>
          </div>

          {dupAnalysis && (() => {
            const isUnknownDup = String(dupAnalysis.verdict || '').toLowerCase() === 'unknown';
            const dupComparedCount = Number(dupAnalysis.comparedCount) || 0;
            const dupUncomparedCount = Number(dupAnalysis.uncomparedCount) || 0;
            const isPartialUnknownDup = isUnknownDup && dupComparedCount > 0 && dupUncomparedCount > 0;
            return (
            <div className="sc-dup-result-box" role="status" data-item-dup-result="true">
              <div className="flex items-center justify-between font-semibold">
                <span>
                  {isUnknownDup
                    ? isPartialUnknownDup
                      ? tx(
                          lang,
                          `${dupUncomparedCount}벌은 비교하지 못했어요`,
                          `${dupUncomparedCount} not compared`
                        )
                      : tx(lang, '비교하지 못했어요', 'Could not compare')
                    : dupAnalysis.similarCount > 0
                      ? tx(
                          lang,
                          `옷장에 비슷한 옷이 ${dupAnalysis.similarCount}벌 있어요`,
                          `${dupAnalysis.similarCount} similar item(s) in your closet`
                        )
                      : tx(lang, '옷장에 겹치는 옷이 없어요', 'No duplicate items found')}
                </span>
                <span className="tabular-nums">
                  {isUnknownDup
                    ? tx(lang, '비교하지 못함', 'Not compared')
                    : tx(lang, `유사도 ${dupAnalysis.maxSimilarity || 0}%`, `${dupAnalysis.maxSimilarity || 0}% match`)}
                </span>
              </div>
              {isUnknownDup ? (
                <p className="text-xs opacity-75 m-0">
                  {lang === 'en'
                    ? isPartialUnknownDup
                      ? `No close match among the ${dupComparedCount} compared. ${dupUncomparedCount} could not be compared because the type and color are missing.`
                      : 'Your closet or the item type could not be read, so nothing was compared.'
                    : isPartialUnknownDup
                      ? `비교한 ${dupComparedCount}벌 가운데 비슷한 옷은 없었어요. ${dupUncomparedCount}벌은 종류와 색이 없어 비교하지 못했어요.`
                      : dupAnalysis.summary || '옷 종류나 옷장을 읽지 못해 비교하지 못했어요.'}
                </p>
              ) : (
                dupAnalysis.summary && <p className="text-xs opacity-75 m-0">{dupAnalysis.summary}</p>
              )}

              {Array.isArray(dupAnalysis.similarItems) && dupAnalysis.similarItems.length > 0 && (
                <div data-item-dup-similar="true">
                  <div className="sc-dup-sub-heading">
                    <span>{tx(lang, '내 옷장 비슷한 옷', 'Similar in Your Closet')}</span>
                    <span className="tabular-nums opacity-70">
                      {tx(lang, `${dupAnalysis.similarItems.length}벌`, `${dupAnalysis.similarItems.length} items`)}
                    </span>
                  </div>
                  <div className="sc-dup-similar-rail">
                    {dupAnalysis.similarItems.map((simItem) => {
                      const simTitle = localizeGarmentName(simItem.name || '', lang);
                      const simPct = Math.round(Number(simItem.similarity) || 0);
                      const wears = Math.max(0, Number(simItem.wear_count) || 0);
                      return (
                        <div
                          key={simItem.id}
                          className="sc-dup-similar-card"
                          data-item-dup-similar-card={simItem.id}
                        >
                          <div className="sc-dup-similar-media">
                            <img
                              src={resolveAssetUrl(simItem.image_url, simItem.category, simItem.subcategory)}
                              alt={simTitle}
                              loading="lazy"
                            />
                            <span className="sc-dup-similar-pct tabular-nums">{simPct}%</span>
                          </div>
                          <span className="sc-dup-similar-name">{simTitle}</span>
                          <span className="text-[11px] opacity-60 tabular-nums">
                            {tx(lang, `${wears}회 착용`, `Worn ${wears}×`)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {Array.isArray(dupAnalysis.pairingOutfits) && dupAnalysis.pairingOutfits.length > 0 && (
                <div data-item-dup-pairings="true">
                  <div className="sc-dup-sub-heading">
                    <span>{tx(lang, '내 옷과 어울리는 코디', 'Outfits with Your Closet')}</span>
                  </div>
                  <div className="sc-dup-pairing-list">
                    {dupAnalysis.pairingOutfits.map((outfit, idx) => {
                      const existing = Array.isArray(outfit.existingItems)
                        ? outfit.existingItems
                        : [];
                      const label =
                        lang === 'en'
                          ? idx === 0
                            ? 'Daily Pairing'
                            : idx === 1
                              ? 'Work Smart'
                              : 'Weekend Casual'
                          : outfit.label || tx(lang, '추천 코디', 'Outfit Pairing');
                      return (
                        <div
                          key={outfit.key || `dup-pair-${idx}`}
                          className="sc-dup-pairing-card"
                          data-item-dup-pairing-card={outfit.key || idx}
                        >
                          <div className="sc-dup-pairing-thumbs">
                            {existing.slice(0, 3).map((g, gIdx) => (
                              <div
                                key={`${outfit.key || idx}-${g.id ?? gIdx}`}
                                className="sc-dup-pairing-thumb"
                              >
                                <img
                                  src={resolveAssetUrl(g.image_url, g.category, g.subcategory)}
                                  alt={localizeGarmentName(g.name || '', lang)}
                                  loading="lazy"
                                />
                              </div>
                            ))}
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="font-semibold truncate">{label}</span>
                            <span className="opacity-65 shrink-0 tabular-nums">
                              {tx(lang, `보유 ${existing.length}벌`, `${existing.length} owned`)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {!isUnknownDup && (
              <div className="sc-dup-decision-row" data-item-dup-decisions="true">
                <button
                  type="button"
                  className="sc-dup-decision-btn"
                  data-item-dup-skip-btn="true"
                  disabled={dupDecisionBusy}
                  onClick={() => void handleDupDecision('skip')}
                >
                  {dupDecision === 'skip' ? <Check size={14} aria-hidden="true" /> : null}
                  <span>{tx(lang, '안 살게요', 'Skip it')}</span>
                </button>
                <button
                  type="button"
                  className="sc-dup-decision-btn is-primary"
                  data-item-dup-buy-btn="true"
                  disabled={dupDecisionBusy}
                  onClick={() => void handleDupDecision('bought')}
                >
                  {dupDecision === 'bought' ? <Check size={14} aria-hidden="true" /> : null}
                  <span>{tx(lang, '구매할게요', "I'll buy it")}</span>
                </button>
              </div>
              )}
            </div>
            );
          })()}

          {promoteOpen && realClosets.length > 0 && (
            <div className="sc-card-box" data-wish-promote-panel="true">
              {promoteOutfitChoice ? (() => {
                const visibleTitles = promoteOutfitChoice.titles
                  .slice(0, 3)
                  .map((title) => title || tx(lang, '이름 없는 코디', 'Untitled outfit'));
                const extraCount = Math.max(0, promoteOutfitChoice.count - visibleTitles.length);
                return (
                  <div
                    role="group"
                    aria-label={tx(lang, '함께 옮길 코디 선택', 'Choose whether to move outfits')}
                    data-wish-promote-outfit-choice="true"
                    style={{ display: 'grid', gap: 10 }}
                  >
                    <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, fontWeight: 500 }}>
                      {tx(
                        lang,
                        `이 옷이 들어 있는 코디 ${promoteOutfitChoice.count}개도 공유 옷장으로 옮길까요? 옮기면 함께 쓰는 사람이 코디 이름과 메모를 볼 수 있어요.${promoteOutfitChoice.privateItemCount > 0 ? ' 내 개인 옷은 보이지 않고 몇 벌인지만 보여요.' : ''}`,
                        `${
                          promoteOutfitChoice.count === 1
                            ? 'Also move the 1 outfit containing this item to the shared closet? Members will be able to see its title and note.'
                            : `Also move the ${promoteOutfitChoice.count} outfits containing this item to the shared closet? Members will be able to see their titles and notes.`
                        }${
                          promoteOutfitChoice.privateItemCount > 0
                            ? ' Your private items will stay hidden, and only the count will be shown.'
                            : ''
                        }`
                      )}
                    </p>
                    {visibleTitles.length > 0 && (
                      <ul
                        data-wish-promote-outfit-titles="true"
                        style={{
                          margin: 0,
                          paddingLeft: 18,
                          fontSize: 12.5,
                          lineHeight: 1.5,
                          opacity: 0.85,
                        }}
                      >
                        {visibleTitles.map((title, idx) => (
                          <li key={`${idx}-${title}`}>{title}</li>
                        ))}
                        {extraCount > 0 && (
                          <li>{tx(lang, `외 ${extraCount}개`, `and ${extraCount} more`)}</li>
                        )}
                      </ul>
                    )}
                    <div className="sc-btn-row-2">
                      <button
                        type="button"
                        disabled={promoting}
                        className="sc-secondary-pill"
                        data-wish-promote-outfits-private="true"
                        style={{ minHeight: 44 }}
                        onClick={() => void handlePromoteToCloset(false)}
                      >
                        {tx(lang, '나만 보기로 두기', 'Keep private')}
                      </button>
                      <button
                        type="button"
                        disabled={promoting}
                        className="sc-secondary-pill"
                        data-wish-promote-outfits-move="true"
                        style={{ minHeight: 44 }}
                        onClick={() => void handlePromoteToCloset(true)}
                      >
                        {tx(lang, '같이 옮기기', 'Move together')}
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={promoting}
                      className="hig-mini-chip"
                      data-wish-promote-outfits-back="true"
                      style={{ justifyContent: 'center', minHeight: 44 }}
                      onClick={() => {
                        triggerHaptic('selection');
                        setPromoteOutfitChoice(null);
                      }}
                    >
                      {tx(lang, '돌아가기', 'Back')}
                    </button>
                  </div>
                );
              })() : (
                <>
                  <span className="sc-section-label">
                    {tx(lang, '어느 옷장으로 옮길까요?', 'Choose target closet')}
                  </span>
                  <div className="hig-quick-size-chips">
                    {realClosets.map((c) => (
                      <button
                        key={c.closetKey}
                        type="button"
                        className={`hig-mini-chip ${promoteTargetKey === c.closetKey ? 'active' : ''}`}
                        onClick={() => setPromoteTargetKey(c.closetKey)}
                      >
                        {c.name}
                      </button>
                    ))}
                  </div>
                  {realClosets.find((c) => c.closetKey === promoteTargetKey)?.closetType === 'shared' && (
                    <>
                      <span className="sc-section-label">
                        {tx(lang, '소유 구분', 'Ownership')}
                      </span>
                      <div className="hig-quick-size-chips">
                        <button
                          type="button"
                          className={`hig-mini-chip ${promoteScope === 'personal' ? 'active' : ''}`}
                          onClick={() => setPromoteScope('personal')}
                        >
                          {tx(lang, '내 옷', 'Mine')}
                        </button>
                        <button
                          type="button"
                          className={`hig-mini-chip ${promoteScope === 'shared' ? 'active' : ''}`}
                          onClick={() => setPromoteScope('shared')}
                        >
                          {tx(lang, '함께 입는 옷', 'Shared')}
                        </button>
                      </div>
                    </>
                  )}

                  <span className="sc-section-label">
                    {tx(lang, '보유 확인 (택 1 필수)', 'Ownership check (Required)')}
                  </span>
                  <div className="hig-quick-size-chips">
                    <button
                      type="button"
                      data-wish-promote-proof="live_camera"
                      className={`hig-mini-chip ${promoteProofMode === 'live_camera' ? 'active' : ''}`}
                      onClick={() => {
                        triggerHaptic('selection');
                        setPromoteProofMode('live_camera');
                      }}
                    >
                      <Camera size={12} aria-hidden="true" style={{ marginRight: 4 }} />
                      {tx(lang, '라이브 1회 촬영 (권장)', 'Live 1-shot (Recommended)')}
                    </button>
                    <button
                      type="button"
                      data-wish-promote-proof="receipt"
                      className={`hig-mini-chip ${promoteProofMode === 'receipt' ? 'active' : ''}`}
                      onClick={() => {
                        triggerHaptic('selection');
                        setPromoteProofMode('receipt');
                      }}
                    >
                      <ReceiptText size={12} aria-hidden="true" style={{ marginRight: 4 }} />
                      {tx(lang, '구매 영수증', 'Receipt')}
                    </button>
                  </div>

                  {promoteProofMode === 'live_camera' ? (
                    <div style={{ display: 'grid', gap: 8 }}>
                      {promoteLiveCapture ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <img
                            src={promoteLiveCapture.frameADataUrl}
                            alt={tx(lang, '실물 촬영본', 'Live capture')}
                            style={{ width: 44, height: 44, borderRadius: 10, objectFit: 'cover' }}
                          />
                          <span style={{ flex: 1, fontSize: 12, fontWeight: 600 }}>
                            {tx(lang, '실물 라이브 촬영 완료 (+40 XP)', 'Live verification ready (+40 XP)')}
                          </span>
                          <button
                            type="button"
                            className="hig-mini-chip"
                            onClick={() => setPromoteLiveCamOpen(true)}
                          >
                            {tx(lang, '다시 찍기', 'Retake')}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="hig-mini-chip active"
                          data-wish-promote-open-camera="true"
                          style={{ justifyContent: 'center', height: 36 }}
                          onClick={() => {
                            triggerHaptic('selection');
                            setPromoteLiveCamOpen(true);
                          }}
                        >
                          <Camera size={13} aria-hidden="true" style={{ marginRight: 5 }} />
                          <span>{tx(lang, '라이브 카메라로 1회 실물 촬영', 'Take 1 Live Verification Photo')}</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <div style={{ display: 'grid', gap: 8 }}>
                      <input
                        ref={promoteReceiptInputRef}
                        type="file"
                        accept="image/*"
                        hidden
                        data-wish-promote-receipt-input="true"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (f) handlePromoteReceiptFile(f);
                        }}
                      />
                      {promoteReceiptData ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <img
                            src={promoteReceiptData}
                            alt={tx(lang, '영수증', 'Receipt')}
                            style={{ width: 44, height: 44, borderRadius: 10, objectFit: 'cover' }}
                          />
                          <span style={{ flex: 1, fontSize: 12, fontWeight: 600 }}>
                            {tx(lang, '구매 영수증 첨부 완료', 'Purchase receipt attached')}
                          </span>
                          <button
                            type="button"
                            className="hig-mini-chip"
                            aria-label={tx(lang, '영수증 첨부 삭제', 'Remove receipt photo')}
                            onClick={() => setPromoteReceiptData('')}
                          >
                            <X size={12} aria-hidden="true" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="hig-mini-chip active"
                          data-wish-promote-pick-receipt="true"
                          style={{ justifyContent: 'center', height: 36 }}
                          onClick={() => promoteReceiptInputRef.current?.click()}
                        >
                          <ReceiptText size={13} aria-hidden="true" style={{ marginRight: 5 }} />
                          <span>{tx(lang, '영수증 · 주문내역 사진 올리기', 'Attach Receipt or Order Screenshot')}</span>
                        </button>
                      )}
                      <p style={{ margin: 0, fontSize: 11.5, lineHeight: 1.45, opacity: 0.72 }}>
                        {tx(
                          lang,
                          '영수증만으로는 구매 후 환불 여부를 자동 확인할 수 없어요(쇼핑몰 주문 연동 추후 예정). 실물 인증(매직) 등급은 라이브 촬영 시 적용됩니다.',
                          'Post-purchase refunds are not tracked from receipts yet (store sync planned later). Live camera capture unlocks Magic verified grade.'
                        )}
                      </p>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={promoting || !promoteTargetKey || !hasPromoteOwnershipProof}
                    className="sc-primary-pill"
                    data-wish-promote-confirm-btn="true"
                    onClick={() => void handlePromoteToCloset()}
                  >
                    {promoting ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
                    <span>{tx(lang, '구매 완료 · 옷장으로 옮기기', 'Confirm purchase & move')}</span>
                  </button>
                </>
              )}
            </div>
          )}

          <LivePossessionCamera
            open={promoteLiveCamOpen}
            purpose="possession_verify"
            garmentId={Number(garment.id)}
            lang={lang}
            title={tx(lang, '구매 완료 실물 1회 촬영', 'Quick Live Ownership Check')}
            onCaptured={(capture) => {
              setPromoteLiveCamOpen(false);
              setPromoteLiveCapture({
                captureProofToken: capture.captureProofToken,
                frameADataUrl: capture.frameADataUrl,
              });
              triggerHaptic('medium');
            }}
            onClose={() => setPromoteLiveCamOpen(false)}
          />

          <div className="flex items-center gap-1.5 text-xs opacity-65 px-1">
            <Lock size={12} aria-hidden="true" />
            <span>
              {tx(
                lang,
                '사고 싶은 옷에 보관 중이에요. 공유 옷장 멤버에게는 보이지 않아요.',
                'Stored in your private wishlist. Shared closet members cannot see it.'
              )}
            </span>
          </div>
        </div>
      )}

      {/* Editable Metadata Form */}
      <form onSubmit={handleSave} className="hig-detail-edit-form" data-official-locked={hasAnyLockedField ? 'true' : 'false'}>
        {hasAnyLockedField && (
          <div className="acq-notice-box" data-item-detail-lock-notice="true">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
              <Lock size={13} aria-hidden="true" />
              {tx(lang, '공식 정보는 수정할 수 없어요', 'Official details are locked')}
            </span>
            <span>
              {tx(
                lang,
                '잠긴 공식 정보는 바꿀 수 없고, 직접 입력한 항목이나 비어 있던 사이즈와 개인 메모·구매 정보만 수정할 수 있어요.',
                'Locked official details are read-only. You can edit unlocked entries, fill in an empty size, and update personal notes and purchase details.'
              )}
            </span>
          </div>
        )}
        {savePending && (
          <div className="acq-notice-box" role="status" data-item-detail-pending="true">
            <span>
              {tx(
                lang,
                '연결을 기다리고 있어요. 인터넷에 연결되면 변경 내용이 저장돼요.',
                'Waiting for a connection. Changes will be saved once you are back online.'
              )}
            </span>
          </div>
        )}

        {isInSharedCloset && (
          <div className="hig-field-group">
            <span className="hig-field-label">
              {tx(lang, '공유 옷장 소유 구분', 'Ownership in Shared Closet')}
            </span>
            <div className="hig-quick-size-chips">
              <button
                type="button"
                className={`hig-mini-chip ${ownershipScope === 'personal' ? 'active' : ''}`}
                onClick={() => setOwnershipScope('personal')}
              >
                {garment.owner_display_name
                  ? tx(lang, `${garment.owner_display_name} 옷`, `${garment.owner_display_name}'s`)
                  : tx(lang, '개인 옷', 'Personal')}
              </button>
              <button
                type="button"
                className={`hig-mini-chip ${ownershipScope === 'shared' ? 'active' : ''}`}
                onClick={() => setOwnershipScope('shared')}
              >
                {tx(lang, '함께 입는 옷', 'Shared')}
              </button>
            </div>
          </div>
        )}

        {isWishlistItem && (
          <div className="hig-field-group">
            <label htmlFor="detail-wishlist-url-input" className="hig-field-label">
              {tx(lang, '상품 링크 (선택)', 'Product Link (Optional)')}
            </label>
            <input
              id="detail-wishlist-url-input"
              type="url"
              className="hig-native-input"
              placeholder="https://..."
              value={wishlistUrl}
              onChange={(e) => setWishlistUrl(e.target.value)}
              maxLength={500}
            />
          </div>
        )}
        <div className="hig-field-grid-2">
          <div className="hig-field-group">
            <label htmlFor="detail-name-input" className="hig-field-label">
              {tx(lang, '아이템명', 'Name')}
            </label>
            <input
              id="detail-name-input"
              type="text"
              className="hig-native-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={isFieldLocked('name')}
              maxLength={120}
            />
          </div>

          <div className="hig-field-group">
            <label htmlFor="detail-brand-input" className="hig-field-label">
              {tx(lang, '브랜드', 'Brand')}
            </label>
            <input
              id="detail-brand-input"
              type="text"
              className="hig-native-input"
              placeholder={tx(lang, '브랜드', 'Brand')}
              value={brand}
              onChange={(e) => setBrand(e.target.value)}
              disabled={isFieldLocked('brand')}
              maxLength={80}
            />
          </div>
        </div>

        <div className="hig-field-group">
          <label className="hig-field-label">{tx(lang, '카테고리', 'Category')}</label>
          <div className="hig-pill-row" role="radiogroup" aria-label={tx(lang, '카테고리', 'Item Category')}>
            {categoryOptions.map((opt) => {
              const active =
                String(category || '').trim().toLowerCase() === opt.key.toLowerCase();
              return (
                <button
                  key={opt.key}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={isFieldLocked('category')}
                  className={`hig-filter-pill ${active ? 'active' : ''}`}
                  onClick={() => {
                    if (isFieldLocked('category')) return;
                    if (opt.key.toLowerCase() === initialCategoryLower) {
                      setCategory(savedCategory);
                      setCategoryChanged(false);
                    } else {
                      setCategory(opt.key);
                      setCategoryChanged(true);
                    }
                  }}
                >
                  {tx(lang, opt.labelKo || opt.label, opt.label)}
                </button>
              );
            })}
          </div>
        </div>

        <div className="hig-field-grid-2">
          <div className="hig-field-group">
            <label htmlFor="detail-material-select" className="hig-field-label">
              {tx(lang, '재질 · 소재', 'Material')}
            </label>
            <select
              id="detail-material-select"
              className="hig-native-input"
              value={fabric}
              disabled={isFieldLocked('fabric')}
              onChange={(e) => setFabric(e.target.value)}
            >
              <option value="">{tx(lang, '선택 안 함', 'Unspecified')}</option>
              {GARMENT_MATERIAL_OPTIONS.map((m) => (
                <option key={m.key} value={m.key}>
                  {tx(lang, m.ko, m.en)}
                </option>
              ))}
            </select>
          </div>

          <div className="hig-field-group">
            <label htmlFor="detail-fit-select" className="hig-field-label">
              {tx(lang, '핏 실루엣', 'Fit')}
            </label>
            <select
              id="detail-fit-select"
              className="hig-native-input"
              value={fit}
              disabled={isFieldLocked('fit')}
              onChange={(e) => setFit(e.target.value)}
            >
              <option value="">{tx(lang, '선택 안 함', 'Unspecified')}</option>
              {FIT_OPTIONS.map((f) => (
                <option key={f.key} value={f.key}>
                  {tx(lang, f.ko, f.en)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {category === 'bottom' && (
          <div className="hig-field-group">
            <label className="hig-field-label">
              {tx(lang, '허리 방식 · 벨트 가능 여부', 'Waistband & Belt')}
            </label>
            <div className="hig-pill-row">
              {WAIST_TYPE_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  disabled={isFieldLocked('garment_details')}
                  className={`hig-filter-pill ${garmentDetails.waist_type === opt.key ? 'active' : ''}`}
                  onClick={() => {
                    if (isFieldLocked('garment_details')) return;
                    setGarmentDetails((prev) => ({
                      ...prev,
                      waist_type: opt.key,
                      belt_compatible: opt.defaultBelt,
                    }));
                  }}
                >
                  {tx(lang, opt.ko, opt.en)}
                </button>
              ))}
              <button
                type="button"
                disabled={isFieldLocked('garment_details')}
                className={`hig-filter-pill ${garmentDetails.belt_compatible === false ? 'active' : ''}`}
                onClick={() => {
                  if (isFieldLocked('garment_details')) return;
                  setGarmentDetails((prev) => ({
                    ...prev,
                    belt_compatible: prev.belt_compatible === false ? true : false,
                  }));
                }}
              >
                {garmentDetails.belt_compatible === false
                  ? tx(lang, '벨트 불가', 'No Belt')
                  : tx(lang, '벨트 가능', 'Belt OK')}
              </button>
            </div>
          </div>
        )}

        {isBagItem && (
          <div className="hig-field-group" data-bag-strap-editor="true">
            <label className="hig-field-label">
              {tx(lang, '가방끈 유무 · 착용 방식', 'Bag Strap & Carry Style')}
            </label>
            <div className="hig-grid-2" style={{ marginBottom: 8 }}>
              <button
                type="button"
                disabled={isFieldLocked('has_strap')}
                className={`hig-filter-pill ${hasStrap ? 'active' : ''}`}
                aria-pressed={hasStrap}
                onClick={() => {
                  if (isFieldLocked('has_strap')) return;
                  setHasStrap(true);
                  if (bagCarryStyle === 'hand_only') setBagCarryStyle('shoulder');
                }}
              >
                {tx(lang, '가방끈 있음', 'Has Strap')}
              </button>
              <button
                type="button"
                disabled={isFieldLocked('has_strap')}
                className={`hig-filter-pill ${!hasStrap ? 'active' : ''}`}
                aria-pressed={!hasStrap}
                onClick={() => {
                  if (isFieldLocked('has_strap')) return;
                  setHasStrap(false);
                  setBagCarryStyle('hand_only');
                }}
              >
                {tx(lang, '가방끈 없음 (핸드캐리)', 'No Strap (Hand-carry)')}
              </button>
            </div>
            {hasStrap && (
              <div className="hig-pill-row" role="radiogroup" aria-label={tx(lang, '가방 드는 방법', 'Bag Carry Style')}>
                {Object.values(BAG_CARRY_STYLES)
                  .filter((s) => s.hasStrap)
                  .map((styleOpt) => {
                    const active = bagCarryStyle === styleOpt.key;
                    return (
                      <button
                        key={styleOpt.key}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        disabled={isFieldLocked('bag_carry_style')}
                        className={`hig-filter-pill ${active ? 'active' : ''}`}
                        onClick={() => {
                          if (isFieldLocked('bag_carry_style')) return;
                          setBagCarryStyle(styleOpt.key);
                        }}
                      >
                        {lang === 'en' ? styleOpt.labelEn : styleOpt.labelKo}
                      </button>
                    );
                  })}
              </div>
            )}
          </div>
        )}

        <div className="hig-field-grid-2">
          <div className="hig-field-group">
            <label htmlFor="detail-price-input" className="hig-field-label">
              {tx(lang, '구매가 (원)', 'Price (KRW)')}
            </label>
            <input
              id="detail-price-input"
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              className="hig-native-input tabular-nums"
              placeholder="89000"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </div>

          <div className="hig-field-group">
            <label htmlFor="detail-purchase-date" className="hig-field-label">
              {tx(lang, '구매시기', 'Purchase Month')}
            </label>
            <input
              id="detail-purchase-date"
              type="month"
              className="hig-native-input tabular-nums"
              value={purchaseDate.slice(0, 7)}
              onChange={(e) => {
                const month = e.target.value;
                const stored = garment.purchase_date || '';
                setPurchaseDate(month && stored.startsWith(month) ? stored : month);
              }}
            />
          </div>
        </div>

        <div className="hig-field-grid-2">
          <div className="hig-field-group">
            <label htmlFor="detail-store-input" className="hig-field-label">
              {tx(lang, '구매처', 'Store')}
            </label>
            <input
              id="detail-store-input"
              type="text"
              className="hig-native-input"
              placeholder={tx(lang, '매장 / 플랫폼', 'Store / Retailer')}
              value={purchaseStore}
              onChange={(e) => setPurchaseStore(e.target.value)}
              maxLength={80}
            />
          </div>

          <div className="hig-field-group">
            <label htmlFor="detail-code-input" className="hig-field-label">
              {tx(lang, '품번', 'Product Code')}
            </label>
            <input
              id="detail-code-input"
              type="text"
              className="hig-native-input tabular-nums"
              placeholder={tx(lang, '예: AB-1234', 'SKU / Code')}
              value={productCode}
              disabled={isFieldLocked('product_code')}
              onChange={(e) => setProductCode(e.target.value)}
              maxLength={64}
            />
          </div>
        </div>

        <div className="hig-field-group">
          <label htmlFor="detail-size-input" className="hig-field-label">
            {tx(lang, '사이즈', 'Size')}
          </label>
          <div className="hig-size-selector-row">
            <input
              id="detail-size-input"
              type="text"
              className="hig-native-input hig-size-input"
              placeholder="M / 100 / 270"
              value={size}
              disabled={isFieldLocked('size')}
              onChange={(e) => setSize(e.target.value)}
              maxLength={32}
            />
            <div className="hig-quick-size-chips">
              {QUICK_SIZES.map((sz) => (
                <button
                  key={sz}
                  type="button"
                  disabled={isFieldLocked('size')}
                  className={`hig-mini-chip ${size === sz ? 'active' : ''}`}
                  onClick={() => {
                    if (isFieldLocked('size')) return;
                    setSize(sz);
                  }}
                >
                  {sz}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="hig-field-group">
          <label htmlFor="detail-comp-input" className="hig-field-label">
            {tx(lang, '소재 혼용률', 'Fiber Composition')}
          </label>
          <input
            id="detail-comp-input"
            type="text"
            className="hig-native-input"
            placeholder={tx(lang, '면 98%, 폴리우레탄 2%', '98% Cotton, 2% Elastane')}
            value={materialComposition}
            disabled={isFieldLocked('material_composition')}
            onChange={(e) => setMaterialComposition(e.target.value)}
            maxLength={140}
          />
        </div>

        <div className="hig-field-group">
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <label htmlFor="detail-care-input" className="hig-field-label m-0">
              {tx(lang, '세탁 · 케어 가이드', 'Washing & Care Guide')}
            </label>
            <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
              {isCareLocked
                ? tx(lang, '공식 세탁 정보 잠금', 'Locked official care')
                : careProfile.source === 'care_label_scan'
                  ? tx(lang, '세탁탭 분석 반영', 'From care label')
                  : careProfile.source === 'mixed'
                    ? careProfile.analysisSource === 'care_label_scan'
                      ? tx(lang, '직접 고른 값과 세탁 라벨 분석', 'Your choices and care label')
                      : careProfile.analysisSource === 'inferred'
                        ? tx(lang, '직접 고른 값과 사진 추정', 'Your choices and photo estimate')
                        : tx(lang, '여러 방법으로 얻은 값', 'From several sources')
                    : careProfile.source === 'user_edited'
                      ? tx(lang, '직접 설정됨', 'Custom')
                      : tx(lang, '소재 자동 추정', 'Auto-inferred')}
            </span>
          </div>

          <div className="rounded-xl border border-black/10 dark:border-white/12 p-3 space-y-2.5 bg-black/[0.02] dark:bg-white/[0.03] mb-2">
            <div className="text-xs font-medium text-neutral-800 dark:text-neutral-200 tabular-nums">
              {[
                ...formatCareSummaryTokens(careProfile, lang),
                ...(!careProfile.tumbleDry && !careProfile.rawLabelText?.tumbleDry
                  ? [tx(lang, '건조기: 확인 안 됨', 'Dryer: Not checked')]
                  : []),
              ].join(' · ') || tx(lang, '세탁 정보 확인 전', 'Care info not set')}
            </div>

            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={tx(lang, '세탁 방식', 'Wash Method')}>
              {CARE_WASH_METHOD_OPTIONS.map((opt) => {
                const active = careProfile.washMethod === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={isCareLocked}
                    onClick={() => {
                      updateCareProfile((prev) => selectCareWashMethod(prev, opt.key));
                    }}
                    className={`min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                      active
                        ? 'bg-neutral-900 text-white border-neutral-900 dark:bg-white dark:text-neutral-950 dark:border-white'
                        : 'border-black/10 dark:border-white/15 text-neutral-600 dark:text-neutral-300'
                    }`}
                  >
                    {lang === 'en' ? opt.en : opt.ko}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {CARE_TUMBLE_OPTIONS.map((opt) => {
                const active = careProfile.tumbleDry === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    aria-pressed={active}
                    disabled={isCareLocked}
                    onClick={() => {
                      updateCareProfile(() => ({
                        tumbleDry: opt.key,
                      }));
                    }}
                    className={`min-h-[32px] px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                      active
                        ? 'bg-neutral-900/10 dark:bg-white/15 border-neutral-900/40 dark:border-white/40 text-neutral-900 dark:text-white font-semibold'
                        : 'border-black/8 dark:border-white/10 text-neutral-500 dark:text-neutral-400'
                    }`}
                  >
                    {lang === 'en' ? opt.en : opt.ko}
                  </button>
                );
              })}

              <button
                type="button"
                aria-pressed={careProfile.needsLaundryNet}
                disabled={isCareLocked}
                onClick={() => {
                  updateCareProfile((prev) => ({
                    needsLaundryNet: !prev.needsLaundryNet,
                  }));
                }}
                className={`min-h-[32px] px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                  careProfile.needsLaundryNet
                    ? 'bg-neutral-900/10 dark:bg-white/15 border-neutral-900/40 dark:border-white/40 text-neutral-900 dark:text-white font-semibold'
                    : 'border-black/8 dark:border-white/10 text-neutral-500 dark:text-neutral-400'
                }`}
              >
                {tx(lang, '세탁망 권장', 'Mesh Bag')}
              </button>

              <button
                type="button"
                aria-pressed={careProfile.colorBleedRisk === 'high'}
                disabled={isCareLocked}
                onClick={() => {
                  updateCareProfile((prev) => ({
                    colorBleedRisk: prev.colorBleedRisk === 'high' ? 'low' : 'high',
                  }));
                }}
                className={`min-h-[32px] px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                  careProfile.colorBleedRisk === 'high'
                    ? 'bg-amber-500/15 border-amber-500/40 text-amber-800 dark:text-amber-300 font-semibold'
                    : 'border-black/8 dark:border-white/10 text-neutral-500 dark:text-neutral-400'
                }`}
              >
                {tx(lang, '이염 주의', 'Color Bleed')}
              </button>
            </div>

            {careProfile.careLabelImageUrl && (
              <div className="pt-1 flex items-center gap-2.5">
                <img
                  src={careProfile.careLabelImageUrl}
                  alt={tx(lang, '저장된 세탁 케어 라벨', 'Saved Care Label')}
                  className="w-14 h-14 rounded-lg object-cover border border-black/10 dark:border-white/15 shrink-0"
                />
                <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                  {tx(lang, '등록 시 촬영한 내부 세탁탭 사진이 보관되어 있습니다.', 'Captured care label photo archived.')}
                </span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={async () => {
                  if (!guardUserPermission(user, 'btn:closet:laundry')) return;
                  triggerHaptic('selection');
                  const memberAtSubmit = getCurrentDeviceMemberId();
                  const previous = loadLaundryBasket(laundryClosetKey);
                  const { state, added } = toggleLaundryBasketItem(
                    Number(garment.id),
                    laundryClosetKey
                  );
                  setInLaundryBasket(added);
                  const result = await pushLaundryBasketToServer(
                    laundryClosetKey,
                    state,
                    apiFetch,
                    { previous }
                  );
                  if (!result.ok) {
                    if (getCurrentDeviceMemberId() === memberAtSubmit) {
                      setInLaundryBasket(
                        loadLaundryBasket(laundryClosetKey).garmentIds.includes(Number(garment.id))
                      );
                    }
                    showToast?.(
                      result.conflict
                        ? tx(
                            lang,
                            '다른 기기에서 세탁 바구니가 변경되어 최신 상태로 맞췄습니다. 다시 확인해 주세요.',
                            'Your laundry basket changed on another device and was refreshed. Please try again.'
                          )
                        : tx(
                            lang,
                            '세탁 바구니에 저장하지 못했어요. 다시 시도해 주세요.',
                            'Could not save to the laundry basket. Please try again.'
                          )
                    );
                    return;
                  }
                  showToast?.(
                    added
                      ? tx(lang, '스마트 세탁 바구니에 담았습니다.', 'Added to Smart Laundry Basket.')
                      : tx(lang, '세탁 바구니에서 제외했습니다.', 'Removed from Smart Laundry Basket.')
                  );
                }}
                className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                  inLaundryBasket
                    ? 'bg-neutral-900 text-white border-neutral-900 dark:bg-white dark:text-neutral-950 dark:border-white'
                    : 'border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10'
                }`}
              >
                <WashingMachine size={14} />
                <span>
                  {inLaundryBasket
                    ? tx(lang, '세탁 바구니 담김', 'In Laundry Basket')
                    : tx(lang, '세탁 바구니 담기', 'Add to Laundry')}
                </span>
              </button>

              <button
                type="button"
                data-open-nearby-care-map="true"
                onClick={() => {
                  triggerHaptic('selection');
                  if (onRequestPremiumFeature) {
                    onRequestPremiumFeature('smart_care', () => setCareMapOpen(true));
                    return;
                  }
                  setCareMapOpen(true);
                }}
                className="min-h-[42px] px-3 py-2 rounded-xl border border-black/15 dark:border-white/15 text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
              >
                <MapPin size={14} />
                <span>{tx(lang, '주변 세탁·수선소 찾기', 'Nearby Cleaners')}</span>
              </button>
            </div>
          </div>

          <input
            id="detail-care-input"
            type="text"
            className="hig-native-input"
            placeholder={tx(lang, '드라이클리닝 또는 찬물 단독 세탁', 'Dry clean or cold gentle wash')}
            value={careTip}
            disabled={isFieldLocked('care_tip')}
            onChange={(e) => setCareTip(e.target.value)}
            maxLength={240}
          />
        </div>

        <div className="hig-field-group">
          <label htmlFor="detail-memo-input" className="hig-field-label">
            {tx(lang, '개인 피팅 메모 (가상 피팅 반영)', 'Personal Fit & Styling Note')}
          </label>
          <textarea
            id="detail-memo-input"
            className="hig-native-textarea"
            rows={2}
            placeholder={tx(
              lang,
              '예: 올려 입으면 복사뼈, 내려 입으면 끌려요',
              'Fit, hem length, tailoring, or styling notes'
            )}
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            maxLength={500}
          />
        </div>

        <div className="hig-detail-footer-actions">
          <button
            id={CARBON_DOM_CONTRACT.itemDetailDeleteBtnId}
            type="button"
            className="hig-danger-outline-btn"
            onClick={handleDelete}
            disabled={deleting || saving}
          >
            <Trash2 size={16} />
            <span>
              {deleting ? tx(lang, '삭제 중...', 'Deleting...') : tx(lang, '삭제', 'Delete')}
            </span>
          </button>

          <button
            id={CARBON_DOM_CONTRACT.itemDetailSaveBtnId}
            type="submit"
            className="hig-secondary-save-btn"
            disabled={saving || deleting}
          >
            <Check size={16} />
            <span>
              {saving
                ? tx(lang, '저장 중...', 'Saving...')
                : hasAnyLockedField && isFieldLocked('name') && isFieldLocked('size')
                  ? tx(lang, '개인 정보 저장', 'Save Personal Info')
                  : tx(lang, '정보 저장', 'Save Details')}
            </span>
          </button>
        </div>
      </form>

      <NearbyCareMapModal
        open={careMapOpen}
        onClose={() => setCareMapOpen(false)}
        user={user}
        garment={{
          ...garment,
          fabric: effectiveFabric,
          material_composition: materialComposition,
          care_tip: careTip,
          garment_details: {
            ...(garmentDetails && typeof garmentDetails === 'object' ? garmentDetails : {}),
            care_profile: careProfile,
          },
        }}
        lang={lang}
      />

      <ResaleListingKitModal
        open={resaleKitOpen}
        onClose={() => setResaleKitOpen(false)}
        initialTab="resale"
        garment={(() => {
          const savedResaleBase = {
            ...garment,
            price: garment.price > 0 ? garment.price : garment.purchase_price,
          };
          const basePriceValue =
            editPrice === editBase.price ? (parseSafePriceKrw(price) ?? 0) : editBase.price;
          const overlaid = {
            ...overlayEditedFields(
              savedResaleBase,
              {
                fabric: effectiveFabric,
                size: size.trim(),
                material_composition: materialComposition.trim(),
                price: parseSafePriceKrw(price) ?? 0,
                purchase_date: purchaseDate.trim(),
                purchase_store: purchaseStore.trim(),
                care_tip: careTip.trim(),
              },
              {
                ...editBase,
                price: basePriceValue,
              }
            ),
            garment_details: {
              ...(garmentDetails && typeof garmentDetails === 'object' ? garmentDetails : {}),
              care_profile: careProfile,
            },
          };
          return buildResaleKitGarmentWithUnsavedEdits(
            { ...overlaid, price: savedResaleBase.price },
            {
              name,
              brand,
              price: overlaid.price,
              localizedName: localizeGarmentName(garment.name || '', lang),
              localizedBrand: localizeBrandName(garment.brand || '', lang),
            },
            {
              name: editBase.name,
              brand: editBase.brand,
              price: basePriceValue,
            }
          );
        })()}
        closetGarments={closetGarments}
        onGarmentsUpdated={(updatedList) => {
          updatedList.forEach((item) => onUpdated?.(item));
        }}
        lang={lang}
        showToast={showToast}
      />

      <PickupRequestSheet
        open={pickupSheetOpen}
        onClose={() => setPickupSheetOpen(false)}
        config={pickupConfig}
        initialGarment={garment}
        closetGarments={closetGarments}
        user={user}
        lang={lang}
        showToast={showToast}
      />

      {!isWishlistItem && lifeSheetOpen && (
        <Suspense fallback={null}>
          <GarmentLifeSheet
            open={lifeSheetOpen}
            onClose={() => setLifeSheetOpen(false)}
            user={user}
            garment={garment}
            closetGarments={closetGarments}
            realClosets={realClosets}
            lang={lang}
            onOpenCalendar={() => {
              setLifeSheetOpen(false);
              onOpenCalendar?.();
            }}
            onGarmentsUpdated={(updatedList) => {
              updatedList.forEach((item) => onUpdated?.(item));
            }}
            showToast={showToast}
          />
        </Suspense>
      )}
    </div>
  );
}

export default function ItemDetailSheet({
  user,
  garment,
  closetGarments = [],
  realClosets = [],
  activeRealClosetKey = '',
  open,
  lang = 'ko',
  onClose,
  onUpdated,
  onDeleted,
  onPromotedToCloset,
  onTryInOutfits,
  onOpenCalendar,
  onRequestPremiumFeature,
  onXpAwarded,
  onProgressionUpdated,
  showToast,
}) {
  if (!open || !garment) return null;

  const displayTitle = localizeGarmentName(garment.name, lang);
  const displayEyebrow = localizeBrandName(garment.brand, lang) || undefined;

  return (
    <ResponsiveSheetModal
      id={CARBON_DOM_CONTRACT.garmentDetailSheetId}
      open={open}
      onClose={onClose}
      lang={lang}
      title={displayTitle}
      eyebrow={displayEyebrow}
      maxWidth={560}
    >
      <ItemDetailContent
        key={`${getPickupAccountKey(user)}-${garment.id}-${lang}`}
        user={user}
        garment={garment}
        closetGarments={closetGarments}
        realClosets={realClosets}
        activeRealClosetKey={activeRealClosetKey}
        lang={lang}
        onClose={onClose}
        onUpdated={onUpdated}
        onDeleted={onDeleted}
        onPromotedToCloset={onPromotedToCloset}
        onTryInOutfits={onTryInOutfits}
        onOpenCalendar={onOpenCalendar}
        onRequestPremiumFeature={onRequestPremiumFeature}
        onXpAwarded={onXpAwarded}
        onProgressionUpdated={onProgressionUpdated}
        showToast={showToast}
      />
    </ResponsiveSheetModal>
  );
}
