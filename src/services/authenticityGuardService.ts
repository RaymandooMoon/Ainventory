import { apiFetch } from '../utils/api.ts';

export interface AuthenticityPartnerMeta {
  id: string;
  region: 'global' | 'korea';
  nameKo: string;
  nameEn: string;
  badgeKo: string;
  badgeEn: string;
  summaryKo: string;
  summaryEn: string;
  standardTurnaroundHours: number;
  expressTurnaroundHours: number;
  standardPriceKrw: number;
  expressPriceKrw: number;
  supportsProMonthlyCredit: boolean;
  available: boolean;
  mode: 'live' | 'sandbox' | 'unconfigured';
  comingSoonReasonKo: string | null;
  comingSoonReasonEn: string | null;
}

export interface AuthenticityAngleSpec {
  key: string;
  labelKo: string;
  labelEn: string;
}

export interface AuthenticityCreditSummary {
  periodYm: string;
  isPro: boolean;
  totalAllowance: number;
  used: number;
  remaining: number;
}

export interface AuthenticityBillingConfig {
  primaryProvider: string;
  mode: 'live' | 'sandbox';
  tossConfigured: boolean;
  portoneConfigured: boolean;
  stripeConfigured: boolean;
  tossClientKey: string | null;
  portoneStoreId: string | null;
}

export interface AuthenticityCheckoutOrder {
  orderId: string;
  garmentId: number;
  partnerId: string;
  partnerNameKo: string;
  partnerNameEn: string;
  turnaroundTier: 'standard' | 'express';
  orderName: string;
  amountKrw: number;
  basePriceKrw: number;
  discountKrw: number;
  perkApplied: string | null;
  currency: string;
  provider: string;
  mode: 'live' | 'sandbox';
  portoneStoreId: string | null;
  expiresAt: string;
}

export interface AuthenticityPartnersResponse {
  ok: boolean;
  partners: AuthenticityPartnerMeta[];
  credits: AuthenticityCreditSummary;
  billingConfig?: AuthenticityBillingConfig;
  sandboxSimulationAllowed?: boolean;
  perks: {
    masterAppraiser: boolean;
    expressDiscountRate: number;
    runewordForging: boolean;
  };
  requiredAnglesByGroup: {
    apparel: AuthenticityAngleSpec[];
    shoes: AuthenticityAngleSpec[];
    bag_accessory: AuthenticityAngleSpec[];
  };
}

export interface MemberCheckOrder {
  orderId: string;
  partnerId: string;
  turnaroundTier: 'standard' | 'express';
  amountKrw: number | null;
  status: string;
  unusable?: boolean;
}

export interface AuthenticitySubmissionRecord {
  paymentStatus?: string | null;
  needsPerson?: boolean;
  id: number;
  submissionUid: string;
  garmentId: number;
  partnerId: string;
  partnerMode: 'live' | 'sandbox';
  partnerOrderId: string | null;
  turnaroundTier: 'standard' | 'express';
  paymentMethod: string;
  paymentOrderId?: string | null;
  paymentProvider?: string | null;
  chargedKrw: number | null;
  discountKrw: number;
  status:
    | 'submitted'
    | 'in_review'
    | 'additional_photos_needed'
    | 'authentic'
    | 'counterfeit'
    | 'inconclusive'
    | 'cancelled';
  verdictConfidence: number | null;
  verdictNotes: string | null;
  certificateCode: string | null;
  certificateSha256: string | null;
  garmentEdited?: boolean;
  garmentEditedAt?: string | null;
  isRecheck?: boolean;
  capturedAngles: Array<{ angleKey: string; labelKo: string; imageSha256: string; supplemental?: boolean }>;
  requestedAdditionalAngles?: string[];
  createdAt: string;
  completedAt: string | null;
  updatedAt: string;
}

export interface CapturedLiveAnglePayload {
  angleKey: string;
  labelKo?: string;
  imageDataUrl: string;
  possessionProofToken: string;
}

export function resolveAngleGroupKey(category?: string, subcategory?: string): 'apparel' | 'shoes' | 'bag_accessory' {
  const cat = String(category || '').trim().toLowerCase();
  const sub = String(subcategory || '').trim().toLowerCase();
  if (cat === 'shoes') return 'shoes';
  if (
    cat === 'bag' ||
    cat === 'accessory' ||
    cat === 'jewelry' ||
    ['bag', 'tote', 'crossbody', 'wallet', 'clutch', 'watch', 'belt'].includes(sub)
  ) {
    return 'bag_accessory';
  }
  return 'apparel';
}

export async function fetchAuthenticityPartners(): Promise<AuthenticityPartnersResponse> {
  return apiFetch('/authenticity/partners', { method: 'GET' }) as Promise<AuthenticityPartnersResponse>;
}

export async function createAuthenticityCheckout(payload: {
  garmentId: number;
  partnerId: string;
  turnaroundTier: 'standard' | 'express';
  amountKrw: number;
  capturedAngles: CapturedLiveAnglePayload[];
}): Promise<{ ok: boolean; checkout: AuthenticityCheckoutOrder }> {
  return apiFetch('/authenticity/checkout', {
    method: 'POST',
    body: JSON.stringify(payload),
  }) as Promise<{ ok: boolean; checkout: AuthenticityCheckoutOrder }>;
}

export async function fetchAuthenticitySubmissions(
  garmentId?: number | string
): Promise<{ ok: boolean; order: MemberCheckOrder | null; submissions: AuthenticitySubmissionRecord[] }> {
  const qs = garmentId != null ? `?garmentId=${encodeURIComponent(String(garmentId))}` : '';
  const result = await apiFetch<{
    _fromOfflineCache?: boolean;
    ok: boolean;
    order: MemberCheckOrder | null;
    submissions: AuthenticitySubmissionRecord[];
  }>(`/authenticity/submissions${qs}`, { method: 'GET' });
  if (result._fromOfflineCache || !result.ok) throw new Error('AUTHENTICITY_STATUS_UNAVAILABLE');
  return result;
}

export async function requestCheckRefund(orderId: string) {
  return apiFetch(`/authenticity/orders/${encodeURIComponent(orderId)}/refund`, { method: 'POST' }) as
    Promise<{ ok: boolean; paymentStatus: string }>;
}

export async function stopWaitingForCheck(id: number) {
  return apiFetch(`/authenticity/submissions/${id}/stop-waiting`, { method: 'POST' }) as
    Promise<{ ok: boolean; submission: AuthenticitySubmissionRecord }>;
}

export async function submitAuthenticityOrder(payload: {
  garmentId: number;
  partnerId: string;
  turnaroundTier: 'standard' | 'express';
  useProCredit: boolean;
  capturedAngles: CapturedLiveAnglePayload[];
  paymentOrderId?: string;
  paymentKey?: string;
  paymentProvider?: string;
}): Promise<{
  ok: boolean;
  submission: AuthenticitySubmissionRecord;
  proCreditsRemaining: number;
}> {
  return apiFetch('/authenticity/submissions', {
    method: 'POST',
    body: JSON.stringify(payload),
    timeoutMs: 25000,
  }) as Promise<{
    ok: boolean;
    submission: AuthenticitySubmissionRecord;
    proCreditsRemaining: number;
  }>;
}

export async function syncAuthenticitySubmissionStatus(
  submissionId: number
): Promise<{
  ok: boolean;
  unchanged: boolean;
  submission: AuthenticitySubmissionRecord;
  promotedRarity?: { tier: string; tokens?: Record<string, string> } | null;
  xpAward?: { awarded: boolean; xpDelta: number; leveledUp?: boolean; newLevel?: number } | null;
  authenticityEdited?: boolean;
  authenticityEditedAt?: string | null;
}> {
  return apiFetch(`/authenticity/submissions/${encodeURIComponent(String(submissionId))}/sync`, {
    method: 'POST',
    timeoutMs: 15000,
  }) as Promise<{
    ok: boolean;
    unchanged: boolean;
    submission: AuthenticitySubmissionRecord;
    promotedRarity?: { tier: string; tokens?: Record<string, string> } | null;
    xpAward?: { awarded: boolean; xpDelta: number; leveledUp?: boolean; newLevel?: number } | null;
    authenticityEdited?: boolean;
    authenticityEditedAt?: string | null;
  }>;
}

export async function submitAdditionalAuthenticityPhotos(
  submissionId: number,
  capturedAngles: CapturedLiveAnglePayload[]
): Promise<{
  ok: boolean;
  submission: AuthenticitySubmissionRecord;
  acceptedCount: number;
}> {
  return apiFetch(
    `/authenticity/submissions/${encodeURIComponent(String(submissionId))}/additional-photos`,
    {
      method: 'POST',
      body: JSON.stringify({ capturedAngles }),
      timeoutMs: 25000,
    }
  ) as Promise<{
    ok: boolean;
    submission: AuthenticitySubmissionRecord;
    acceptedCount: number;
  }>;
}

export async function simulateSandboxAuthenticityVerdict(
  submissionId: number,
  verdict: 'authentic' | 'inconclusive' | 'additional_photos_needed' = 'authentic',
  requestedAngles?: string[]
): Promise<{
  ok: boolean;
  submission: AuthenticitySubmissionRecord;
  promotedRarity?: { tier: string; tokens?: Record<string, string> } | null;
  xpAward?: { awarded: boolean; xpDelta: number; leveledUp?: boolean; newLevel?: number } | null;
  authenticityEdited?: boolean;
  authenticityEditedAt?: string | null;
}> {
  return apiFetch(`/authenticity/submissions/${encodeURIComponent(String(submissionId))}/simulate-verdict`, {
    method: 'POST',
    body: JSON.stringify({
      verdict,
      confidence: verdict === 'inconclusive' ? 45 : 99,
      ...(requestedAngles?.length ? { requestedAngles } : {}),
    }),
  }) as Promise<{
    ok: boolean;
    submission: AuthenticitySubmissionRecord;
    promotedRarity?: { tier: string; tokens?: Record<string, string> } | null;
    xpAward?: { awarded: boolean; xpDelta: number; leveledUp?: boolean; newLevel?: number } | null;
    authenticityEdited?: boolean;
    authenticityEditedAt?: string | null;
  }>;
}

export async function saveGarmentRunewordInscription(
  garmentId: number,
  inscription: string
): Promise<{ ok: boolean; garmentId: number; customRuneNote: string | null }> {
  return apiFetch(`/authenticity/garments/${encodeURIComponent(String(garmentId))}/inscription`, {
    method: 'PATCH',
    body: JSON.stringify({ inscription }),
  }) as Promise<{ ok: boolean; garmentId: number; customRuneNote: string | null }>;
}
