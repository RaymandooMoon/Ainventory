/**
 * Picks the HQ screen for the /hq entry. The Charm view is off unless the
 * build sets VITE_HQ_CHARM=1 (masterplan F); it is a separate chunk, so
 * /connect loads exactly what it did before.
 */
import { Suspense, lazy } from 'react';
import { ConnectPage } from './connect/ConnectPage.tsx';
import { resolveHqView } from './hqView.ts';

export const CharmPageLazy = lazy(() => import('./charm/CharmPage.tsx').then((m) => ({ default: m.CharmPage })));
export const LegalPageLazy = lazy(() => import('./legal/LegalPage.tsx').then((m) => ({ default: m.LegalPage })));

export function HqRoot({ search, charmFlag }: { search: string; charmFlag: string | undefined }) {
  const view = resolveHqView(search, charmFlag);
  if (view === 'connect') return <ConnectPage />;
  return (
    <Suspense fallback={null}>
      {view === 'charm' ? <CharmPageLazy /> : <LegalPageLazy doc={view} search={search} />}
    </Suspense>
  );
}
