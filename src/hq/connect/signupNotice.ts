import { HQ_COPY } from '../hqCopy.ts';
import type { HqLang } from '../hqCopy.ts';

/** Login sends a turned-away signup back with ?signup=paused|review|age and OAuth errors with ?auth_error=cancelled|failed (masterplan H). */
export function signupNoticeFor(search: string, lang: HqLang): string | null {
  const params = new URLSearchParams(search);
  const reason = params.get('signup');
  if (reason === 'paused') return HQ_COPY[lang].signupPaused;
  if (reason === 'review') return HQ_COPY[lang].signupReview;
  if (reason === 'age') return HQ_COPY[lang].signupAge;
  const authError = params.get('auth_error');
  if (authError === 'cancelled') return HQ_COPY[lang].authCancelled;
  if (authError === 'failed') return HQ_COPY[lang].authFailed;
  return null;
}

/** A first sign-up came back for the age question; the next sign-in carries the answer. */
export const asksForAge = (search: string): boolean => new URLSearchParams(search).get('signup') === 'age';
