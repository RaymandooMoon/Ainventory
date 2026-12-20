/**
 * Picks the HQ screen for the /hq entry. The Charm view is off unless the
 * build sets VITE_HQ_CHARM=1 (masterplan F); it is a separate chunk, so
 * /connect loads exactly what it did before.
 */
import { Suspense, lazy } from 'react';
import { ConnectPage } from './connect/ConnectPage.tsx';
import type { HqLang } from './hqCopy.ts';
import { resolveHqView } from './hqView.ts';

export const CharmPageLazy = lazy(() => import('./charm/CharmPage.tsx').then((m) => ({ default: m.CharmPage })));
export const LegalPageLazy = lazy(() => import('./legal/LegalPage.tsx').then((m) => ({ default: m.LegalPage })));

function parseLangOverride(search: string): HqLang | undefined {
  const raw = new URLSearchParams(search).get('lang');
  return raw === 'ko' || raw === 'en' ? raw : undefined;
}

export function HqRoot({ search, charmFlag }: { search: string; charmFlag: string | undefined }) {
  const view = resolveHqView(search, charmFlag);
  const initialLang = parseLangOverride(search);
  if (view === 'connect') return <ConnectPage initialLang={initialLang} />;
  return (
    <Suspense fallback={null}>
      {view === 'charm' ? <CharmPageLazy initialLang={initialLang} /> : <LegalPageLazy doc={view} search={search} />}
    </Suspense>
  );
}
