/**
 * Mooncrew privacy policy and terms, published as-is for the beta (decision D12).
 * The text comes straight from docs/legal/hq, so the page and the reviewed
 * markdown cannot drift. Everything renders as React text; no HTML is injected.
 */
import privacyEn from '../../../docs/legal/hq/PRIVACY_POLICY.en.md?raw';
import privacyKo from '../../../docs/legal/hq/PRIVACY_POLICY.ko.md?raw';
import termsEn from '../../../docs/legal/hq/TERMS_OF_SERVICE.en.md?raw';
import termsKo from '../../../docs/legal/hq/TERMS_OF_SERVICE.ko.md?raw';
import january4PrivacyEn from '../../../docs/legal/hq/2027-01-04/PRIVACY_POLICY.en.md?raw';
import january4PrivacyKo from '../../../docs/legal/hq/2027-01-04/PRIVACY_POLICY.ko.md?raw';
import january4TermsEn from '../../../docs/legal/hq/2027-01-04/TERMS_OF_SERVICE.en.md?raw';
import january4TermsKo from '../../../docs/legal/hq/2027-01-04/TERMS_OF_SERVICE.ko.md?raw';
import january27PrivacyEn from '../../../docs/legal/hq/2027-01-27/PRIVACY_POLICY.en.md?raw';
import january27PrivacyKo from '../../../docs/legal/hq/2027-01-27/PRIVACY_POLICY.ko.md?raw';
import january27TermsEn from '../../../docs/legal/hq/2027-01-27/TERMS_OF_SERVICE.en.md?raw';
import january27TermsKo from '../../../docs/legal/hq/2027-01-27/TERMS_OF_SERVICE.ko.md?raw';
import february2TermsEn from '../../../docs/legal/hq/2027-02-02/TERMS_OF_SERVICE.en.md?raw';
import february2TermsKo from '../../../docs/legal/hq/2027-02-02/TERMS_OF_SERVICE.ko.md?raw';
import { HQ_COPY } from '../hqCopy.ts';
import type { HqLang } from '../hqCopy.ts';
import { parseLegalMarkdown, pickLegalLang } from './legalMarkdown.ts';
import type { LegalBlock } from './legalMarkdown.ts';
import { usePolicyInForce } from '../usePolicyInForce.ts';
import { HQ_ADMIN_KEY_AGE_FROM, HQ_RETENTION_TERMS_FROM } from '../../shared/hqPolicyDate.js';
import { LEGAL_EDITIONS, PRIVACY_EDITIONS, resolveLegalVersion } from './legalVersion.ts';
import type { LegalEdition } from './legalVersion.ts';
import '../connect/connect.css';
import './legal.css';

export type LegalDoc = 'privacy' | 'terms';

/** The dates are in src/shared/hqPolicyDate.js; the 27 January texts start with the admin key rule. */
const SOURCES: Record<LegalEdition, Record<LegalDoc, Record<HqLang, string>>> = {
  first: {
    privacy: { en: privacyEn, ko: privacyKo },
    terms: { en: termsEn, ko: termsKo },
  },
  '2027-01-04': {
    privacy: { en: january4PrivacyEn, ko: january4PrivacyKo },
    terms: { en: january4TermsEn, ko: january4TermsKo },
  },
  '2027-01-27': {
    privacy: { en: january27PrivacyEn, ko: january27PrivacyKo },
    terms: { en: january27TermsEn, ko: january27TermsKo },
  },
  '2027-02-02': {
    privacy: { en: january27PrivacyEn, ko: january27PrivacyKo },
    terms: { en: february2TermsEn, ko: february2TermsKo },
  },
};

function editionDate(edition: string, lang: HqLang): string {
  const [year, month, day] = edition.split('-').map(Number);
  return new Intl.DateTimeFormat(lang === 'ko' ? 'ko-KR' : 'en-GB', { dateStyle: 'long', timeZone: 'UTC' })
    .format(Date.UTC(year, month - 1, day));
}

const TEXT_TAGS = { h1: 'h1', h2: 'h2', h3: 'h3', p: 'p', note: 'p' } as const;

function Block({ block }: { block: LegalBlock }) {
  if (block.kind === 'list') return <ul>{block.items.map((item, i) => <li key={i}>{item}</li>)}</ul>;
  if (block.kind === 'table') {
    return (
      <div className="hq-legal-table">
        <table>
          <thead><tr>{block.head.map((cell, i) => <th key={i} scope="col">{cell}</th>)}</tr></thead>
          <tbody>{block.rows.map((row, r) => <tr key={r}>{row.map((cell, c) => <td key={c}>{cell}</td>)}</tr>)}</tbody>
        </table>
      </div>
    );
  }
  const Tag = TEXT_TAGS[block.kind];
  return <Tag className={block.kind === 'note' ? 'hq-legal-note' : undefined}>{block.text}</Tag>;
}

export function LegalPage({ doc, search }: { doc: LegalDoc; search: string }) {
  const lang = pickLegalLang(search, typeof navigator === 'undefined' ? 'en' : navigator.language);
  const other: HqLang = lang === 'ko' ? 'en' : 'ko';
  const january4 = usePolicyInForce();
  const january27 = usePolicyInForce(HQ_ADMIN_KEY_AGE_FROM);
  const february2 = usePolicyInForce(HQ_RETENTION_TERMS_FROM);
  const inForce = january27 ? '2027-01-27' : january4 ? '2027-01-04' : 'first';
  const { shown, coming, following } = doc === 'terms'
    ? resolveLegalVersion<LegalEdition>(search, february2 ? '2027-02-02' : inForce, LEGAL_EDITIONS)
    : resolveLegalVersion<LegalEdition>(search, inForce, PRIVACY_EDITIONS);
  const address = (to: HqLang, edition: string | null) => `/hq/?view=${doc}&lang=${to}${edition ? `&version=${edition}` : ''}`;
  const blocks = parseLegalMarkdown(SOURCES[shown][doc][lang], lang);
  const t = HQ_COPY[lang];
  return (
    <main className="hq-connect hq-legal" data-testid={`hq-legal-${doc}`} lang={lang}>
      <nav className="hq-legal-nav">
        <a href="/hq/">{HQ_COPY[lang].legalBack}</a>
        <a href={address(other, coming ? shown : null)} hrefLang={other} lang={other}>{HQ_COPY[other].legalLanguage}</a>
      </nav>
      {coming ? (
        <p className="hq-legal-note" data-testid="hq-legal-version">
          {t.legalIsNext.replace('{date}', editionDate(shown, lang))}{' '}
          <a href={address(lang, null)}>{t.legalShowCurrent}</a>
        </p>
      ) : null}
      {following ? (
        <p className="hq-legal-note" data-testid="hq-legal-following">
          {t.legalHasNext.replace('{date}', editionDate(following, lang))}{' '}
          <a href={address(lang, following)}>{t.legalShowNext}</a>
        </p>
      ) : null}
      {blocks.map((block, i) => <Block key={i} block={block} />)}
    </main>
  );
}
