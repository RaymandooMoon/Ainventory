/**
 * Picks the HQ screen for the /hq entry. The Charm view is off unless the
 * build sets VITE_HQ_CHARM=1 (masterplan F); it is a separate chunk, so
 * /connect loads exactly what it did before.
 */
import { Suspense, lazy, useEffect } from 'react';
import { ConnectPage } from './connect/ConnectPage.tsx';
import { resolveHqLang } from './hqCopy.ts';
import type { HqLang } from './hqCopy.ts';
import { resolveHqView } from './hqView.ts';
import type { HqView } from './hqView.ts';

export const CharmPageLazy = lazy(() => import('./charm/CharmPage.tsx').then((m) => ({ default: m.CharmPage })));
export const LegalPageLazy = lazy(() => import('./legal/LegalPage.tsx').then((m) => ({ default: m.LegalPage })));
export const AccountPageLazy = lazy(() => import('./account/AccountPage.tsx').then((m) => ({ default: m.AccountPage })));
export const DemoPageLazy = lazy(() => import('./DemoPage.tsx').then((m) => ({ default: m.DemoPage })));

const HQ_DOCUMENT_TITLES: Readonly<Record<HqLang, Readonly<Record<HqView, string>>>> = Object.freeze({
  en: {
    connect: 'Mooncrew — Connect your AI',
    charm: 'Mooncrew — Charm',
    privacy: 'Mooncrew — Privacy',
    terms: 'Mooncrew — Terms',
    demo: 'Mooncrew — Demo',
    account: 'Mooncrew — Account',
  },
  ko: {
    connect: 'Mooncrew — AI 연결하기',
    charm: 'Mooncrew — 참 뷰',
    privacy: 'Mooncrew — 개인정보처리방침',
    terms: 'Mooncrew — 이용약관',
    demo: 'Mooncrew — 시연',
    account: 'Mooncrew — 계정',
  },
});

function parseLangOverride(search: string): HqLang | undefined {
  const raw = new URLSearchParams(search).get('lang');
  return raw === 'ko' || raw === 'en' ? raw : undefined;
}

export function HqRoot({ search, charmFlag }: { search: string; charmFlag: string | undefined }) {
  const view = resolveHqView(search, charmFlag);
  const initialLang = parseLangOverride(search);
  const effectiveLang = initialLang ?? resolveHqLang(typeof navigator === 'undefined' ? 'en' : navigator.language);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.lang = effectiveLang;
    document.title = HQ_DOCUMENT_TITLES[effectiveLang][view];
  }, [effectiveLang, view]);

  if (view === 'connect') return <ConnectPage initialLang={initialLang} />;
  return (
    <Suspense fallback={null}>
      {view === 'charm' ? (
        <CharmPageLazy initialLang={initialLang} />
      ) : view === 'demo' ? (
        <DemoPageLazy initialLang={initialLang} />
      ) : view === 'account' ? (
        <AccountPageLazy lang={effectiveLang} search={search} />
      ) : (
        <LegalPageLazy doc={view} search={search} />
      )}
    </Suspense>
  );
}
