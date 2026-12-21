import type { UserProfile } from '../contracts/carbonDesignContract.ts';
import { apiFetch } from '../utils/api.ts';

export interface AiConsentResponse {
  ok: boolean;
  aiProcessingConsentAt: string | null;
  user?: UserProfile;
}

/** Grants (`true`) or withdraws (`false`) consent to send photos/body profile to Google Gemini. */
export async function setAiProcessingConsent(granted: boolean): Promise<AiConsentResponse> {
  return apiFetch<AiConsentResponse>('/auth/ai-consent', {
    method: 'POST',
    body: JSON.stringify({ granted }),
  });
}
