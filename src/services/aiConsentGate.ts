/**
 * AI processing consent gate (App Store 5.1.2(i), docs/STORE_SUBMISSION_CHECKLIST.md §8-3).
 *
 * Before a signed-in user's own photo (face included), body measurements/profile or the
 * garment photos of a try-on leave the device for Google's Gemini models, they see a
 * one-time consent modal. This module is the framework-free bus between the call sites
 * (onboarding photo analysis, realistic try-on, the API client's 428 handler) and the
 * modal mounted in App. It imports nothing from the API client to avoid an import cycle.
 */

export const AI_CONSENT_REQUIRED_CODE = 'AI_CONSENT_REQUIRED';
/** Studio fallback reason used when the user said "not now". */
export const AI_CONSENT_DECLINED_REASON = 'ai_consent_declined';

/** Automatic retries right after a "not now" are answered without asking again. */
export const AI_CONSENT_DECLINE_COOLDOWN_MS = 15_000;

export interface AiConsentUserLike {
  id?: number | string | null;
  aiProcessingConsentAt?: string | null;
  isSampleDemo?: boolean;
  isSiteDemo?: boolean;
}

/** Shows the modal and calls `resolve(true)` once consent is saved, `resolve(false)` on "not now". */
export type AiConsentPromptHandler = (resolve: (granted: boolean) => void) => void;

interface GateState {
  gated: boolean;
  consentAt: string | null;
}

let state: GateState = { gated: false, consentAt: null };
let promptHandler: AiConsentPromptHandler | null = null;
let pendingRequest: Promise<boolean> | null = null;
let lastDeclinedAt = 0;
let nowFn: () => number = () => Date.now();

/**
 * Only real signed-in accounts are gated. Sample-closet guests and the read-only site demo
 * have no account to record consent on and never send their own photo (the server refuses
 * them before any Gemini call in production).
 */
export function isAiConsentGatedUser(user: AiConsentUserLike | null | undefined): boolean {
  if (!user) return false;
  const id = Number(user.id);
  if (!Number.isFinite(id) || id <= 0) return false;
  return !user.isSampleDemo && !user.isSiteDemo;
}

/** Keeps the gate in step with the signed-in user (call whenever the user object changes). */
export function syncAiConsentFromUser(user: AiConsentUserLike | null | undefined): void {
  const consentAt =
    typeof user?.aiProcessingConsentAt === 'string' && user.aiProcessingConsentAt.trim()
      ? user.aiProcessingConsentAt
      : null;
  state = { gated: isAiConsentGatedUser(user), consentAt };
}

export function hasAiProcessingConsent(): boolean {
  return !state.gated || Boolean(state.consentAt);
}

/**
 * Refreshes the gate from a live source (e.g. GET /auth/me) before uploading a photo so
 * consent withdrawn on another tab or device stops the upload before bytes leave the device.
 * Ungated accounts (sample/site demo) pass without a server check. For gated accounts,
 * any failed or empty live read clears cached consent (fail closed).
 */
export async function verifyAndSyncAiConsent<T extends AiConsentUserLike>(
  readCurrentUser: () => Promise<T | null>,
  fallbackUser?: AiConsentUserLike | null
): Promise<{ verified: boolean; user: T | null }> {
  const gated = fallbackUser !== undefined ? isAiConsentGatedUser(fallbackUser) : state.gated;
  if (!gated) {
    return { verified: true, user: null };
  }
  try {
    const freshUser = await readCurrentUser();
    if (!freshUser) {
      state = { gated: true, consentAt: null };
      return { verified: false, user: null };
    }
    syncAiConsentFromUser(freshUser);
    return { verified: true, user: freshUser };
  } catch {
    state = { gated: true, consentAt: null };
    return { verified: false, user: null };
  }
}

export function registerAiConsentPrompt(handler: AiConsentPromptHandler): () => void {
  promptHandler = handler;
  return () => {
    if (promptHandler === handler) promptHandler = null;
  };
}

/**
 * Asks for consent (one modal at a time; concurrent callers share it). Resolves false without
 * asking when the user declined moments ago or no modal is mounted — the caller must not send.
 */
export function requestAiProcessingConsent(): Promise<boolean> {
  if (pendingRequest) return pendingRequest;
  if (lastDeclinedAt && nowFn() - lastDeclinedAt < AI_CONSENT_DECLINE_COOLDOWN_MS) {
    return Promise.resolve(false);
  }
  const handler = promptHandler;
  if (!handler) return Promise.resolve(false);
  const request = new Promise<boolean>((resolve) => {
    let settled = false;
    handler((granted) => {
      if (settled) return;
      settled = true;
      if (granted) {
        lastDeclinedAt = 0;
        state = { ...state, consentAt: state.consentAt || new Date(nowFn()).toISOString() };
      } else {
        lastDeclinedAt = nowFn();
      }
      resolve(Boolean(granted));
    });
  });
  // The handler may answer synchronously, so clear the shared request once it settles.
  pendingRequest = request;
  void request.then(() => {
    if (pendingRequest === request) pendingRequest = null;
  });
  return request;
}

/** A fresh tap by the user (retry, new photo) may ask again even right after "not now". */
export function clearAiConsentDeclineCooldown(): void {
  lastDeclinedAt = 0;
}

/** True when sending is allowed: not gated, already agreed, or agreed in the modal now. */
export async function ensureAiProcessingConsent(): Promise<boolean> {
  if (hasAiProcessingConsent()) return true;
  return requestAiProcessingConsent();
}

export function isAiConsentRequiredError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { status?: unknown; data?: { code?: unknown; error?: unknown } };
  return (
    candidate.data?.code === AI_CONSENT_REQUIRED_CODE ||
    candidate.data?.error === AI_CONSENT_REQUIRED_CODE ||
    candidate.status === 428
  );
}

/** Test-only: resets module state and optionally swaps the clock. */
export function __resetAiConsentGateForTests(clock?: () => number): void {
  state = { gated: false, consentAt: null };
  promptHandler = null;
  pendingRequest = null;
  lastDeclinedAt = 0;
  nowFn = clock || (() => Date.now());
}
