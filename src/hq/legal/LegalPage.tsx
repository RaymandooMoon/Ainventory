/**
 * Mooncrew privacy policy and terms, published as-is for the beta (decision D12).
 * The text comes straight from docs/legal/hq, so the page and the reviewed
 * markdown cannot drift. Everything renders as React text; no HTML is injected.
 */
import privacyEn from '../../../docs/legal/hq/PRIVACY_POLICY.en.md?raw';
import privacyKo from '../../../docs/legal/hq/PRIVACY_POLICY.ko.md?raw';
import termsEn from '../../../docs/legal/hq/TERMS_OF_SERVICE.en.md?raw';
import termsKo from '../../../docs/legal/hq/TERMS_OF_SERVICE.ko.md?raw';
import { HQ_COPY } from '../hqCopy.ts';
import type { HqLang } from '../hqCopy.ts';
import { parseLegalMarkdown, pickLegalLang } from './legalMarkdown.ts';
import type { LegalBlock } from './legalMarkdown.ts';
import '../connect/connect.css';
import './legal.css';

export type LegalDoc = 'privacy' | 'terms';

const SOURCES: Record<LegalDoc, Record<HqLang, string>> = {
  privacy: { en: privacyEn, ko: privacyKo },
  terms: { en: termsEn, ko: termsKo },
};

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
  const blocks = parseLegalMarkdown(SOURCES[doc][lang], lang);
  return (
    <main className="hq-connect hq-legal" data-testid={`hq-legal-${doc}`} lang={lang}>
      <nav className="hq-legal-nav">
        <a href="/hq/">{HQ_COPY[lang].legalBack}</a>
        <a href={`/hq/?view=${doc}&lang=${other}`} hrefLang={other} lang={other}>{HQ_COPY[other].legalLanguage}</a>
      </nav>
      {blocks.map((block, i) => <Block key={i} block={block} />)}
    </main>
  );
}
