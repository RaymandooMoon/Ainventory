import { HQ_ADMIN_KEY_AGE_FROM, HQ_RETENTION_TERMS_FROM } from '../../shared/hqPolicyDate.js';
import { usePolicyInForce } from '../usePolicyInForce.ts';
import type { HqLang } from '../hqCopy.ts';
import { ADMIN_KEY_NOTICE, POLICY_NOTICE_COPY, RETENTION_NOTICE } from './policyNoticeCopy.ts';

/** Between the two effective dates only the 27 January changes are left. The links open the texts that come next. */
export function PolicyNotice({ lang }: { lang: HqLang }) {
  const updated = usePolicyInForce();
  const keyAgeInForce = usePolicyInForce(HQ_ADMIN_KEY_AGE_FROM);
  if (keyAgeInForce) return null;
  const t = POLICY_NOTICE_COPY[lang];
  const key = ADMIN_KEY_NOTICE[lang];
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
        <a href={`/hq/?view=terms&lang=${lang}&version=next`}>{t.terms}</a>
        <a href={`/hq/?view=privacy&lang=${lang}&version=next`}>{t.privacy}</a>
      </p>
    </section>
  );
}

/** A correction of its own: announced on 2 January with 30 days' notice, and only in the terms. */
export function RetentionNotice({ lang }: { lang: HqLang }) {
  if (usePolicyInForce(HQ_RETENTION_TERMS_FROM)) return null;
  const t = RETENTION_NOTICE[lang];
  return (
    <section className="hq-policy-notice" data-testid="hq-retention-notice" aria-labelledby="hq-retention-notice-title">
      <h2 id="hq-retention-notice-title">{t.title}</h2>
      <ul>{[t.now, t.next, t.why].map((line) => <li key={line}>{line}</li>)}</ul>
      <p>{t.until}</p>
      <p className="hq-policy-notice-links">
        <a href={`/hq/?view=terms&lang=${lang}&version=2027-02-02`}>{t.terms}</a>
      </p>
    </section>
  );
}
