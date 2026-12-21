import type { UserProfile } from '../contracts/carbonDesignContract.ts';
import { apiFetch } from '../utils/api.ts';
import { type AiConsentUserLike, verifyAndSyncAiConsent } from './aiConsentGate.ts';

export interface AiConsentResponse {
  ok: boolean;
  aiProcessingConsentAt: string | null;
  user?: UserProfile;
}

interface AuthMeConsentResponse {
  user?: UserProfile;
  _fromOfflineCache?: boolean;
}

/** Grants (`true`) or withdraws (`false`) consent to send photos/body profile to Google Gemini. */
export async function setAiProcessingConsent(granted: boolean): Promise<AiConsentResponse> {
  return apiFetch<AiConsentResponse>('/auth/ai-consent', {
    method: 'POST',
    body: JSON.stringify({ granted }),
  });
}

/**
 * Reads the live consent state from the server (`/auth/me`, no cache) and syncs the
 * local consent gate before any photo upload. Ignores offline/fallback cache replies
 * so stale local state can never bypass a withdrawal made elsewhere.
 */
export async function refreshAiProcessingConsent(
  fallbackUser?: AiConsentUserLike | null
): Promise<{ verified: boolean; user: UserProfile | null }> {
  return verifyAndSyncAiConsent<UserProfile>(async () => {
    const res = await apiFetch<AuthMeConsentResponse>('/auth/me', {
      cache: 'no-store',
    });
    if (!res?.user || res._fromOfflineCache) {
      return null;
    }
    return res.user;
  }, fallbackUser);
}
