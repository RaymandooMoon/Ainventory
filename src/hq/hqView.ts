/**
 * Which HQ screen the /hq entry renders. The Charm view (masterplan F) is
 * behind the build flag VITE_HQ_CHARM=1 and is off by default; without it
 * every URL keeps rendering /connect exactly as before. `?view=privacy`,
 * `?view=terms`, `?view=demo` and `?view=account` need no flag.
 */
export type HqView = 'connect' | 'charm' | 'privacy' | 'terms' | 'demo' | 'account';

/** The legal pages (decision D12), the demo walkthrough and the account screen need no flag. */
export function resolveHqView(search: string, charmFlag: string | undefined): HqView {
  const view = new URLSearchParams(search).get('view');
  if (view === 'privacy' || view === 'terms' || view === 'demo' || view === 'account') return view;
  return view === 'charm' && String(charmFlag ?? '').trim() === '1' ? 'charm' : 'connect';
}
