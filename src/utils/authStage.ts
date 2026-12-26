import { resolveInitialTabFromPath, type AppNavTab } from './logoTransition.ts';

export type AuthStageMode = 'intro' | 'auth';

const SAMPLE_LINK_TABS: ReadonlySet<AppNavTab> = new Set([
  'outfits',
  'closet',
  'calendar',
  'stats',
]);

/**
 * Resolves the initial LoginView stage.
 * Always opens in Boro-style 'intro' ("Get started") by default unless an explicit
 * form bypass query (?stage=auth, ?autostart=1, or ?verify_token=...) is present.
 */
export function resolveInitialAuthStage(search = ''): AuthStageMode {
  if (!search) return 'intro';
  const params = new URLSearchParams(search.startsWith('?') ? search : `?${search}`);
  if (
    params.get('stage') === 'auth' ||
    params.get('auth_stage') === 'auth' ||
    params.get('autostart') === '1' ||
    Boolean(params.get('verify_token'))
  ) {
    return 'auth';
  }
  return 'intro';
}

export function isSampleDemoRequest(search: string): boolean {
  return new URLSearchParams(search).get('try') === 'sample';
}

/**
 * Picks the tab to open after sign-in or sample demo entry.
 * Preserves the address tab only when opened via `?try=sample`;
 * normal sign-in and the sample button keep landing on `'outfits'`.
 */
export function resolveSampleEntryTab(pathname: string, fromSampleLink: boolean): AppNavTab {
  if (!fromSampleLink) return 'outfits';
  const tab = resolveInitialTabFromPath(pathname);
  return SAMPLE_LINK_TABS.has(tab) ? tab : 'outfits';
}
