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

export interface AuthenticityPartnersResponse {
  ok: boolean;
  partners: AuthenticityPartnerMeta[];
  credits: AuthenticityCreditSummary;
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

export interface AuthenticitySubmissionRecord {
  id: number;
  submissionUid: string;
  garmentId: number;
  partnerId: string;
  partnerMode: 'live' | 'sandbox';
  partnerOrderId: string | null;
  turnaroundTier: 'standard' | 'express';
  paymentMethod: string;
  chargedKrw: number;
  discountKrw: number;
  status: 'submitted' | 'in_review' | 'authentic' | 'counterfeit' | 'inconclusive' | 'cancelled';
  verdictConfidence: number | null;
  verdictNotes: string | null;
  certificateCode: string | null;
  certificateSha256: string | null;
  capturedAngles: Array<{ angleKey: string; labelKo: string; imageSha256: string }>;
  createdAt: string;
  completedAt: string | null;
  updatedAt: string;
}

export interface CapturedLiveAnglePayload {
  angleKey: string;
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

export async function fetchAuthenticitySubmissions(
  garmentId?: number | string
): Promise<{ ok: boolean; submissions: AuthenticitySubmissionRecord[] }> {
  const qs = garmentId != null ? `?garmentId=${encodeURIComponent(String(garmentId))}` : '';
  return apiFetch(`/authenticity/submissions${qs}`, { method: 'GET' }) as Promise<{
    ok: boolean;
    submissions: AuthenticitySubmissionRecord[];
  }>;
}

export async function submitAuthenticityOrder(payload: {
  garmentId: number;
  partnerId: string;
  turnaroundTier: 'standard' | 'express';
  useProCredit: boolean;
  capturedAngles: CapturedLiveAnglePayload[];
}): Promise<{
  ok: boolean;
  submission: AuthenticitySubmissionRecord;
  proCreditsRemaining: number;
}> {
  return apiFetch('/authenticity/submissions', {
    method: 'POST',
    body: JSON.stringify(payload),
  }) as Promise<{
    ok: boolean;
    submission: AuthenticitySubmissionRecord;
    proCreditsRemaining: number;
  }>;
}

export async function simulateSandboxAuthenticityVerdict(
  submissionId: number,
  verdict: 'authentic' | 'inconclusive' = 'authentic'
): Promise<{
  ok: boolean;
  submission: AuthenticitySubmissionRecord;
  promotedRarity?: { tier: string; tokens?: Record<string, string> } | null;
  xpAward?: { awarded: boolean; xpDelta: number; leveledUp?: boolean; newLevel?: number } | null;
}> {
  return apiFetch(`/authenticity/submissions/${encodeURIComponent(String(submissionId))}/simulate-verdict`, {
    method: 'POST',
    body: JSON.stringify({ verdict, confidence: verdict === 'authentic' ? 99 : 45 }),
  }) as Promise<{
    ok: boolean;
    submission: AuthenticitySubmissionRecord;
    promotedRarity?: { tier: string; tokens?: Record<string, string> } | null;
    xpAward?: { awarded: boolean; xpDelta: number; leveledUp?: boolean; newLevel?: number } | null;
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
