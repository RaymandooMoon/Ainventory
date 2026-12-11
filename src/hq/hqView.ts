/**
 * Which HQ screen the /hq entry renders. The Charm view (masterplan F) is
 * behind the build flag VITE_HQ_CHARM=1 and is off by default; without it
 * every URL keeps rendering /connect exactly as before.
 */
export type HqView = 'connect' | 'charm';

export function resolveHqView(search: string, charmFlag: string | undefined): HqView {
  const wantsCharm = new URLSearchParams(search).get('view') === 'charm';
  return wantsCharm && String(charmFlag ?? '').trim() === '1' ? 'charm' : 'connect';
}
