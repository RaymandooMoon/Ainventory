export type ResaleCleaningMethod = 'dry_clean' | 'hand_wash' | 'wool_delicate' | 'specialty_care' | 'wash';
export type ResaleRepairStatus = 'recorded' | 'none' | 'unknown';

export interface ResaleProofGarmentInput {
  id?: number | string | null;
  price?: number | string | null;
  purchase_price?: number | string | null;
  purchase_date?: string | null;
  purchase_store?: string | null;
  acquisition_type?: string | null;
  ownership_proof_method?: string | null;
  receipt_image_url?: string | null;
  receipt_verified_at?: string | null;
  receipt_meta?: object | string | null;
  receipt_meta_json?: string | null;
  receipt?: object | string | null;
  wear_count?: number | string | null;
  last_worn_date?: string | null;
  last_washed_date?: string | null;
  wash_count?: number | string | null;
  dry_clean_count?: number | string | null;
  care_tip?: string | null;
  care_profile?: object | null;
  garment_details?: object | string | null;
  garment_details_json?: string | null;
  care_events?: ReadonlyArray<object> | null;
  careEvents?: ReadonlyArray<object> | null;
  care_history?: ReadonlyArray<object> | null;
  repairs?: ReadonlyArray<object> | null;
  repair_count?: number | string | null;
  has_repairs?: boolean | null;
  wear_logs?: ReadonlyArray<object> | null;
  barcode?: string | null;
  product_code?: string | null;
}

export interface ResaleProofOptions {
  lang?: string;
  receipt?: object | string | null;
  lastWashedDate?: string | null;
  careEvents?: ReadonlyArray<object> | null;
  repairs?: ReadonlyArray<object> | null;
  wearLogs?: ReadonlyArray<object> | null;
}

export interface WhitelistedPurchaseProof {
  readonly hasData: boolean;
  readonly hasReceipt: boolean;
  readonly purchaseMonth: string | null;
  readonly receiptMonth: string | null;
  readonly storeName: string | null;
  readonly storeChannelKey: string | null;
  readonly priceKrw: number | null;
  readonly receiptTotalKrw: number | null;
  readonly receiptDateMismatch: boolean;
  readonly receiptConflict: boolean;
}

export interface WhitelistedCareHistory {
  readonly hasData: boolean;
  readonly wearCount: number;
  readonly lastWornMonth: string | null;
  readonly cleaningMethod: ResaleCleaningMethod | null;
  readonly cleaningCount: number;
  readonly lastCleanedMonth: string | null;
  readonly careLabelScanned: boolean;
  readonly repairCount: number;
  readonly repairStatus: ResaleRepairStatus;
  readonly lastRepairMonth: string | null;
}

export interface ResaleListingProofBundle {
  readonly purchase: {
    readonly hasData: boolean;
    readonly hasReceipt: boolean;
    readonly purchaseMonth: string | null;
    readonly receiptMonth: string | null;
    readonly storeOrChannel: string | null;
    readonly priceKrw: number | null;
    readonly receiptTotalKrw: number | null;
    readonly receiptDateMismatch: boolean;
    readonly receiptConflict: boolean;
    readonly summary: string | null;
    readonly bulletLine: string | null;
  };
  readonly care: {
    readonly hasData: boolean;
    readonly wearCount: number;
    readonly lastWornMonth: string | null;
    readonly cleaningMethod: ResaleCleaningMethod | null;
    readonly cleaningCount: number;
    readonly lastCleanedMonth: string | null;
    readonly careLabelScanned: boolean;
    readonly repairCount: number;
    readonly repairStatus: ResaleRepairStatus;
    readonly lastRepairMonth: string | null;
    readonly lines: readonly string[];
    readonly bulletLines: readonly string[];
  };
}

export function normalizeYearMonth(raw: unknown): string | null;
export function parseSafePriceKrw(raw: unknown): number | null;
export function formatResalePriceKrw(amount: unknown, lang?: string): string;
export function sanitizeStoreOrChannel(raw: unknown): string | null;
export function whitelistPurchaseProof(garment: ResaleProofGarmentInput | object | null | undefined, receiptOverride?: object | string | null): WhitelistedPurchaseProof;
export function formatPurchaseProofLine(proof: WhitelistedPurchaseProof | null | undefined, lang?: string): string | null;
export function whitelistCareHistory(garment: ResaleProofGarmentInput | object | null | undefined, options?: Omit<ResaleProofOptions, 'lang' | 'receipt'>): WhitelistedCareHistory;
export function formatCareHistoryLines(care: WhitelistedCareHistory | null | undefined, lang?: string): string[];
export function buildResaleListingProof(garment: ResaleProofGarmentInput | object | null | undefined, options?: ResaleProofOptions): ResaleListingProofBundle;
