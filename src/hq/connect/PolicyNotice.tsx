import { usePolicyInForce } from '../usePolicyInForce.ts';
import type { HqLang } from '../hqCopy.ts';
import { POLICY_NOTICE_COPY } from './policyNoticeCopy.ts';

/** The seven-day notice the terms and the privacy policy promise (section 11). Goes away when the new texts are in force. */
export function PolicyNotice({ lang }: { lang: HqLang }) {
  if (usePolicyInForce()) return null;
  const t = POLICY_NOTICE_COPY[lang];
  return (
    <section className="hq-policy-notice" data-testid="hq-policy-notice" aria-labelledby="hq-policy-notice-title">
      <h2 id="hq-policy-notice-title">{t.title}</h2>
      <ul>{t.changes.map((change) => <li key={change}>{change}</li>)}</ul>
      <p>{t.until}</p>
      <p className="hq-policy-notice-links">
        <a href={`/hq/?view=terms&lang=${lang}&version=next`}>{t.terms}</a>
        <a href={`/hq/?view=privacy&lang=${lang}&version=next`}>{t.privacy}</a>
      </p>
    </section>
  );
}
