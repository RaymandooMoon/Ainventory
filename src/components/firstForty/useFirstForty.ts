import { useCallback, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  isFirstFortyOpen,
  summarizeFirstForty,
  type FirstFortyGarment,
} from '../../services/firstFortyQuest.ts';
import {
  readFirstFortyState,
  saveFirstFortyState,
  type FirstFortyState,
} from '../../services/firstFortyStore.ts';
import { isSiteDemoUser } from '../../utils/api.ts';

interface FirstFortyUser {
  readonly id?: number | string | null;
  readonly isSampleDemo?: boolean;
  readonly isSiteDemo?: boolean;
  readonly role?: string | null;
  readonly defaultCloset?: string | null;
}

interface UseFirstFortyInput {
  readonly user: FirstFortyUser | null | undefined;
  readonly activeCloset?: string | null;
  readonly garments: readonly FirstFortyGarment[];
  readonly closetLoaded: boolean;
  readonly onShownChange?: (shown: boolean) => void;
}

/** Same width at which the wardrobe panel moves beside the stage (OutfitWardrobeDrawer.css). */
const WIDE_QUERY = '(min-width: 600px)';

function subscribeWide(notify: () => void): () => void {
  const query = window.matchMedia(WIDE_QUERY);
  query.addEventListener('change', notify);
  return () => query.removeEventListener('change', notify);
}

export function useFirstForty({
  user,
  activeCloset,
  garments,
  closetLoaded,
  onShownChange,
}: UseFirstFortyInput) {
  const memberId = user?.id ?? null;
  const summary = useMemo(() => summarizeFirstForty(garments, memberId), [garments, memberId]);
  const [override, setOverride] = useState<{ memberId: unknown; state: FirstFortyState } | null>(null);
  const stored = useMemo(() => readFirstFortyState(memberId), [memberId]);
  const state = override && override.memberId === memberId ? override.state : stored;
  const update = useCallback(
    (patch: Partial<FirstFortyState>) =>
      setOverride({ memberId, state: saveFirstFortyState(memberId, patch) }),
    [memberId]
  );
  const open = isFirstFortyOpen({
    memberId,
    isSampleAccount: Boolean(user?.isSampleDemo) || isSiteDemoUser(user),
    defaultCloset: user?.defaultCloset,
    activeCloset,
    closetLoaded,
    count: summary.count,
  });
  const shown = open && !state.closed;
  const isWide = useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE_QUERY).matches,
    () => false
  );

  // Before paint, so the first guide bar never shows together with the card.
  useLayoutEffect(() => {
    onShownChange?.(shown);
    return () => onShownChange?.(false);
  }, [onShownChange, shown]);

  return { summary, state, update, open, shown, isWide };
}
