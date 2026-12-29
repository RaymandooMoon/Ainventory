import { HQ_ADMIN_KEY_AGE_FROM } from '../../shared/hqPolicyDate.js';
import { usePolicyInForce } from '../usePolicyInForce.ts';
import { HQ_COPY, type HqLang } from '../hqCopy.ts';
import { ADMIN_KEY_NOTICE, POLICY_NOTICE_COPY } from './policyNoticeCopy.ts';

/** Keep just the admin key notice between the two effective dates. */
export function PolicyNotice({ lang }: { lang: HqLang }) {
  const updated = usePolicyInForce();
  const keyAgeInForce = usePolicyInForce(HQ_ADMIN_KEY_AGE_FROM);
  if (keyAgeInForce) return null;
  const t = POLICY_NOTICE_COPY[lang];
  const key = ADMIN_KEY_NOTICE[lang];
  const links = updated ? HQ_COPY[lang] : t;
  const version = updated ? '' : '&version=next';
  return (
    <section className="hq-policy-notice" data-testid="hq-policy-notice" aria-labelledby="hq-policy-notice-title">
      <h2 id="hq-policy-notice-title">{updated ? key.title : t.title}</h2>
      {updated ? <ul>{key.changes.map((change) => <li key={change}>{change}</li>)}</ul> : (
        <>
          <ul>{t.changes.map((change) => <li key={change}>{change}</li>)}</ul>
          <p>{t.until}</p>
        </>
      )}
      <p className="hq-policy-notice-links">
        <a href={`/hq/?view=terms&lang=${lang}${version}`}>{links.terms}</a>
        <a href={`/hq/?view=privacy&lang=${lang}${version}`}>{links.privacy}</a>
      </p>
    </section>
  );
}
