/**
 * Garment Registration In-Progress Draft Store
 *
 * Dual-tier persistence:
 * 1. Synchronous in-memory cache for zero-flicker immediate resume when the user
 *    re-taps (+) after an accidental swipe/close.
 * 2. IndexedDB mirror (`ainventory_garment_drafts_v1`) so multi-MB live camera
 *    photos, cutouts, receipts, and official lookup snapshots survive mobile
 *    browser tab reloads without hitting localStorage 5 MB quota errors.
 */

export const GARMENT_DRAFT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const IDB_NAME = 'ainventory_garment_drafts_v1';
const IDB_STORE = 'drafts';
const IDB_VERSION = 1;

export interface AddGarmentExistingDraft {
  readonly step?: number;
  readonly captureProofToken?: string;
  readonly frontPreview?: string | null;
  readonly backPreview?: string | null;
  readonly neckTagPreview?: string | null;
  readonly careLabelPreview?: string | null;
  readonly activePreviewSide?: 'front' | 'back';
  readonly showOriginal?: boolean;
  readonly frontCutout?: Record<string, unknown> | null;
  readonly backCutout?: Record<string, unknown> | null;
  readonly cutoutStatusFront?: string;
  readonly cutoutStatusBack?: string;
  readonly needsStudioFront?: boolean;
  readonly needsStudioBack?: boolean;
  readonly cutoutSource?: string;
  readonly analysisStatus?: string;
  readonly analysisNote?: string;
  readonly webLookupStatus?: string;
  readonly webMatch?: Record<string, unknown> | null;
  readonly officialImageCutout?: string | null;
  readonly usingOfficialPhoto?: boolean;
  readonly dirtyFields?: readonly string[];
  readonly category?: string;
  readonly subcategory?: string;
  readonly name?: string;
  readonly colorName?: string;
  readonly colorHex?: string;
  readonly material?: string;
  readonly textureFeel?: string;
  readonly fit?: string;
  readonly hasStrap?: boolean;
  readonly bagCarryStyle?: string;
  readonly garmentDetails?: Record<string, unknown>;
  readonly seasons?: readonly string[];
  readonly thickness?: string;
  readonly waterResistant?: boolean;
  readonly styleMood?: string;
  readonly formality?: string;
  readonly fitNote?: string;
  readonly brand?: string;
  readonly productCode?: string;
  readonly price?: string;
  readonly purchaseDate?: string;
  readonly purchaseStore?: string;
  readonly ownershipScope?: string;
  readonly wishlistUrl?: string;
  readonly wishlistPriority?: string;
  readonly size?: string;
  readonly materialComposition?: string;
  readonly careTip?: string;
  readonly careProfileOverride?: Record<string, unknown> | null;
  readonly officialSourceUrl?: string;
}

export interface NewAcquisitionDraft {
  readonly channel?: 'offline' | 'online';
  readonly onlineInputMode?: 'url' | 'capture';
  readonly tagPrimaryImg?: string | null;
  readonly tagSecondaryImg?: string | null;
  readonly detectedBarcode?: string;
  readonly manualQuery?: string;
  readonly productUrl?: string;
  readonly captureNotice?: string;
  readonly screenshots?: {
    readonly main?: string | null;
    readonly back?: string | null;
    readonly size?: string | null;
    readonly care?: string | null;
  };
  readonly lookupToken?: string;
  readonly snapshot?: Record<string, unknown> | null;
  readonly duplicateCheck?: Record<string, unknown> | null;
  readonly selectedSize?: string;
  readonly personalNote?: string;
  readonly saveTarget?: 'wishlist' | 'closet';
  readonly proofMode?: 'live_camera' | 'receipt';
  readonly liveCaptureProof?: Record<string, unknown> | null;
  readonly receiptImageData?: string;
}

export interface GarmentRegistrationDraft {
  readonly version: 1;
  readonly scopeKey: string;
  readonly entryMode: 'existing' | 'new_acquisition';
  readonly updatedAt: number;
  readonly existing?: AddGarmentExistingDraft;
  readonly newAcquisition?: NewAcquisitionDraft;
}

const memoryDrafts = new Map<string, GarmentRegistrationDraft>();
const pendingIdbTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function normalizeDraftScopeKey(scopeKey?: string | null): string {
  const raw = String(scopeKey || '').trim();
  return raw || 'default';
}

function hasText(val: unknown): boolean {
  return typeof val === 'string' && val.trim().length > 0;
}

export function hasMeaningfulExistingDraft(
  draft?: AddGarmentExistingDraft | null
): boolean {
  if (!draft || typeof draft !== 'object') return false;
  if (
    Boolean(draft.frontPreview) ||
    Boolean(draft.backPreview) ||
    Boolean(draft.neckTagPreview) ||
    Boolean(draft.careLabelPreview) ||
    hasText(draft.captureProofToken) ||
    Boolean(draft.webMatch) ||
    (typeof draft.step === 'number' && draft.step > 0)
  ) {
    return true;
  }
  return (
    hasText(draft.name) ||
    hasText(draft.brand) ||
    hasText(draft.productCode) ||
    hasText(draft.price) ||
    hasText(draft.purchaseDate) ||
    hasText(draft.purchaseStore) ||
    hasText(draft.size) ||
    hasText(draft.materialComposition) ||
    hasText(draft.careTip) ||
    hasText(draft.fitNote) ||
    hasText(draft.wishlistUrl) ||
    hasText(draft.officialSourceUrl)
  );
}

export function hasMeaningfulNewAcquisitionDraft(
  draft?: NewAcquisitionDraft | null
): boolean {
  if (!draft || typeof draft !== 'object') return false;
  const shots = draft.screenshots;
  const hasShot = Boolean(shots?.main || shots?.back || shots?.size || shots?.care);
  return (
    hasText(draft.lookupToken) ||
    Boolean(draft.snapshot) ||
    Boolean(draft.tagPrimaryImg) ||
    Boolean(draft.tagSecondaryImg) ||
    hasText(draft.detectedBarcode) ||
    hasText(draft.manualQuery) ||
    hasText(draft.productUrl) ||
    hasShot ||
    hasText(draft.selectedSize) ||
    hasText(draft.personalNote) ||
    Boolean(draft.liveCaptureProof) ||
    hasText(draft.receiptImageData)
  );
}

export function hasMeaningfulGarmentDraft(
  draft?: GarmentRegistrationDraft | null
): boolean {
  if (!draft || typeof draft !== 'object') return false;
  if (draft.entryMode === 'existing') {
    return hasMeaningfulExistingDraft(draft.existing);
  }
  if (draft.entryMode === 'new_acquisition') {
    return hasMeaningfulNewAcquisitionDraft(draft.newAcquisition);
  }
  return false;
}

export function isDraftExpired(
  draft: GarmentRegistrationDraft | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!draft || !Number.isFinite(draft.updatedAt)) return true;
  return nowMs - draft.updatedAt > GARMENT_DRAFT_TTL_MS;
}

export function buildDraftSummaryTitle(
  draft: GarmentRegistrationDraft | null | undefined,
  lang: 'ko' | 'en' = 'ko'
): string {
  const isEn = lang === 'en';
  if (!draft) return '';
  if (draft.entryMode === 'new_acquisition') {
    const na = draft.newAcquisition;
    const snapName = String((na?.snapshot as { name?: string } | null)?.name || '').trim();
    const snapBrand = String((na?.snapshot as { brand?: string } | null)?.brand || '').trim();
    if (snapBrand && snapName) return `${snapBrand} · ${snapName}`;
    if (snapName) return snapName;
    if (hasText(na?.manualQuery)) return String(na?.manualQuery).trim();
    if (hasText(na?.detectedBarcode)) {
      return isEn
        ? `Barcode ${String(na?.detectedBarcode).trim()}`
        : `바코드 ${String(na?.detectedBarcode).trim()}`;
    }
    if (hasText(na?.productUrl)) {
      return isEn ? 'Official link lookup in progress' : '공식 상품 링크 입력 중';
    }
    return isEn ? 'Official product lookup' : '공식 상품 정보 등록 중';
  }

  const ex = draft.existing;
  const brand = String(ex?.brand || '').trim();
  const name = String(ex?.name || '').trim();
  if (brand && name) return `${brand} · ${name}`;
  if (name) return name;
  if (brand) return brand;

  const photoCount = [
    ex?.frontPreview,
    ex?.backPreview,
    ex?.neckTagPreview,
    ex?.careLabelPreview,
  ].filter(Boolean).length;
  if (photoCount > 0) {
    return isEn
      ? `Live camera draft (${photoCount} photo${photoCount > 1 ? 's' : ''})`
      : `라이브 촬영 사진 ${photoCount}장 임시 저장됨`;
  }
  return isEn ? 'Live camera item draft' : '실물 등록 입력 중';
}

function openDraftDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'scopeKey' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function putDraftInIdb(draft: GarmentRegistrationDraft): Promise<void> {
  const db = await openDraftDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(draft);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

async function deleteDraftFromIdb(scopeKey: string): Promise<void> {
  const db = await openDraftDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(scopeKey);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

async function getDraftFromIdb(scopeKey: string): Promise<GarmentRegistrationDraft | null> {
  const db = await openDraftDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(scopeKey);
      req.onsuccess = () => {
        const result = (req.result as GarmentRegistrationDraft | undefined) ?? null;
        db.close();
        resolve(result);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

/**
 * Instant synchronous lookup from in-memory draft map (used on initial render of AddGarmentModal).
 */
export function getGarmentDraftSync(
  scopeKey?: string | null,
  nowMs: number = Date.now()
): GarmentRegistrationDraft | null {
  const key = normalizeDraftScopeKey(scopeKey);
  const existing = memoryDrafts.get(key);
  if (!existing) return null;
  if (isDraftExpired(existing, nowMs) || !hasMeaningfulGarmentDraft(existing)) {
    memoryDrafts.delete(key);
    void deleteDraftFromIdb(key);
    return null;
  }
  return existing;
}

/**
 * Loads draft from memory or IndexedDB (survives mobile tab reloads).
 */
export async function loadGarmentDraft(
  scopeKey?: string | null,
  nowMs: number = Date.now()
): Promise<GarmentRegistrationDraft | null> {
  const sync = getGarmentDraftSync(scopeKey, nowMs);
  if (sync) return sync;

  const key = normalizeDraftScopeKey(scopeKey);
  const stored = await getDraftFromIdb(key);
  if (!stored) return null;
  if (isDraftExpired(stored, nowMs) || !hasMeaningfulGarmentDraft(stored)) {
    void deleteDraftFromIdb(key);
    return null;
  }
  memoryDrafts.set(key, stored);
  return stored;
}

/**
 * Saves an in-progress draft synchronously in memory and mirrors it to IndexedDB (debounced 220ms).
 * Automatically clears storage if the payload no longer has meaningful input.
 */
export function saveGarmentDraft(draft: GarmentRegistrationDraft): void {
  const key = normalizeDraftScopeKey(draft.scopeKey);
  const normalized: GarmentRegistrationDraft = {
    ...draft,
    version: 1,
    scopeKey: key,
    updatedAt: Number.isFinite(draft.updatedAt) ? draft.updatedAt : Date.now(),
  };

  if (!hasMeaningfulGarmentDraft(normalized)) {
    clearGarmentDraft(key);
    return;
  }

  memoryDrafts.set(key, normalized);

  const prevTimer = pendingIdbTimers.get(key);
  if (prevTimer) {
    clearTimeout(prevTimer);
  }
  const timer = setTimeout(() => {
    pendingIdbTimers.delete(key);
    const latest = memoryDrafts.get(key);
    if (latest && hasMeaningfulGarmentDraft(latest)) {
      void putDraftInIdb(latest);
    }
  }, 220);
  pendingIdbTimers.set(key, timer);
}

/**
 * Immediately clears an in-progress draft (called on successful submit or explicit "Start fresh").
 */
export function clearGarmentDraft(scopeKey?: string | null): void {
  const key = normalizeDraftScopeKey(scopeKey);
  const prevTimer = pendingIdbTimers.get(key);
  if (prevTimer) {
    clearTimeout(prevTimer);
    pendingIdbTimers.delete(key);
  }
  memoryDrafts.delete(key);
  void deleteDraftFromIdb(key);
}
