import { HQ_COPY } from '../hqCopy.ts';
import type { HqLang } from '../hqCopy.ts';

/** Login sends a turned-away signup back with ?signup=paused|review and OAuth errors with ?auth_error=cancelled|failed (masterplan H). */
export function signupNoticeFor(search: string, lang: HqLang): string | null {
  const params = new URLSearchParams(search);
  const reason = params.get('signup');
  if (reason === 'paused') return HQ_COPY[lang].signupPaused;
  if (reason === 'review') return HQ_COPY[lang].signupReview;
  const authError = params.get('auth_error');
  if (authError === 'cancelled') return HQ_COPY[lang].authCancelled;
  if (authError === 'failed') return HQ_COPY[lang].authFailed;
  return null;
}
