import { HQ_COPY } from '../hqCopy.ts';
import type { HqLang } from '../hqCopy.ts';

/** Login sends a turned-away signup back with ?signup=paused|review (masterplan H). */
export function signupNoticeFor(search: string, lang: HqLang): string | null {
  const reason = new URLSearchParams(search).get('signup');
  if (reason === 'paused') return HQ_COPY[lang].signupPaused;
  if (reason === 'review') return HQ_COPY[lang].signupReview;
  return null;
}
