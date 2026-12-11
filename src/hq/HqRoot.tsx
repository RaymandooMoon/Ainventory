/**
 * Picks the HQ screen for the /hq entry. The Charm view is off unless the
 * build sets VITE_HQ_CHARM=1 (masterplan F); it is a separate chunk, so
 * /connect loads exactly what it did before.
 */
import { Suspense, lazy } from 'react';
import { ConnectPage } from './connect/ConnectPage.tsx';
import { resolveHqView } from './hqView.ts';

export const CharmPageLazy = lazy(() => import('./charm/CharmPage.tsx').then((m) => ({ default: m.CharmPage })));

export function HqRoot({ search, charmFlag }: { search: string; charmFlag: string | undefined }) {
  if (resolveHqView(search, charmFlag) !== 'charm') return <ConnectPage />;
  return (
    <Suspense fallback={null}>
      <CharmPageLazy />
    </Suspense>
  );
}
