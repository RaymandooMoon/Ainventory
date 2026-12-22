import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import {
  buildEconomyCloudPayload,
  createEconomyTxId,
  mergeRemoteEconomyState,
  shouldPushMergedEconomyToCloud,
  type CloudEconomyRemoteState,
} from '../../services/economyCloudSync.ts';
import { guardUserPermission } from '../../utils/accessControl.ts';
import { apiFetch } from '../../utils/api.ts';
import { tx } from '../../utils/i18n.ts';
import { triggerHaptic } from '../../utils/nativeBridge.ts';
import {
  DEFAULT_LIGHTING_INTENSITY,
  DEMO_CYBERPUNK_LIGHTING_INTENSITY,
  ECONOMY_STATE_EVENT,
  STORE_MULTI_DRAW_COUNT,
  clampLightingIntensity,
  consumeGuaranteedPrism,
  createDemoCyberpunkEconomyState,
  equipStageBackground,
  getStageBackgroundById,
  hasFreeDailyDrawRemaining,
  loadStoredEconomyState,
  normalizeLightingPreset,
  rollBackgroundGacha,
  rollBackgroundGachaMulti,
  saveStoredEconomyState,
  updateStageLightingSettings,
} from '../../utils/stageBackgroundCatalog.ts';
import type {
  GachaRollOutcome,
  GuaranteedPrismTier,
  MultiGachaRollOutcome,
  StageBackgroundItem,
  StageEconomyState,
  StageLightingPresetId,
} from '../../utils/stageBackgroundCatalog.ts';
import { getLocalDateKey } from '../../utils/tomorrowPromptPolicy.ts';

export interface StudioEconomyUserLike {
  readonly id?: number | string | null;
  readonly isSampleDemo?: boolean;
  readonly isSiteDemo?: boolean;
  readonly role?: string | null;
  readonly username?: string | null;
  readonly permissions?: string[] | null;
  readonly adminContactEmail?: string | null;
  readonly onboarding?: {
    readonly status?: string | null;
  } | null;
  readonly [key: string]: unknown;
}

export interface StageLightingPatch {
  readonly lightingPreset?: StageLightingPresetId | string;
  readonly lightingIntensity?: number;
}

export interface StoreSingleDrawResult extends GachaRollOutcome {
  readonly drawnItem: StageBackgroundItem;
  readonly isDuplicate: boolean;
}

export interface UseStudioStageEconomyOptions {
  readonly user: StudioEconomyUserLike | null | undefined;
  readonly isDemoShowcaseAccount: boolean;
  readonly hasGarments: boolean;
  readonly lang?: string;
  readonly showToast?: (message: string) => void;
  readonly onRequestPremiumFeature?: (featureKey: string, onUnlocked: () => void) => void;
}

export interface UseStudioStageEconomyResult {
  readonly economyState: StageEconomyState;
  readonly equippedStageBg: StageBackgroundItem;
  readonly isEquippedStageOutdoor: boolean;
  readonly freeDailyDrawAvailable: boolean;
  readonly showFreeDrawBubble: boolean;
  readonly defaultLightingIntensity: number;
  readonly bgPickerOpen: boolean;
  readonly storeOpen: boolean;
  readonly handleOpenBackgroundPicker: () => void;
  readonly handleCloseBgPicker: () => void;
  readonly handleOpenStoreFromHeader: () => void;
  readonly handleOpenStoreFromBgPicker: () => void;
  readonly handleCloseStore: () => void;
  readonly handleSelectStageBackground: (bgId: string) => void;
  readonly handleUpdateStageLighting: (patch: StageLightingPatch) => void;
  readonly handlePerformStoreDraw: () => StoreSingleDrawResult;
  readonly handlePerformStoreMultiDraw: () => MultiGachaRollOutcome;
  readonly handleConsumeGuaranteedPrism: (prismTier: GuaranteedPrismTier) => StoreSingleDrawResult;
}

interface EconomyCloudResponse {
  readonly state?: CloudEconomyRemoteState | null;
  readonly economy?: CloudEconomyRemoteState | null;
}

interface EconomyTxPayloadSpec {
  readonly txType: 'gacha_draw' | 'gacha_multi_draw' | 'prism_draw';
  readonly usedFreeDraw?: boolean;
  readonly eventDate?: string;
  readonly drawCount?: number;
  readonly prismTier?: GuaranteedPrismTier;
}

interface HydrateMemberEconomyParams {
  readonly isCancelled: () => boolean;
  readonly hydratedRef: MutableRefObject<boolean>;
  readonly latestVersionRef: MutableRefObject<number>;
  readonly setEconomyState: Dispatch<SetStateAction<StageEconomyState>>;
}

interface EquipActionParams {
  readonly isDemoShowcaseAccount: boolean;
  readonly lang: string;
  readonly showToast?: (message: string) => void;
  readonly setEconomyState: Dispatch<SetStateAction<StageEconomyState>>;
}

const SUPPRESSED_FREE_DRAW_ONBOARDING_STATUSES = new Set([
  'not_started',
  'in_progress',
  'deferred',
]);

export function resolveInitialStudioEconomyState(
  isDemoShowcaseAccount: boolean,
  storedState?: StageEconomyState
): StageEconomyState {
  const base = storedState ?? loadStoredEconomyState();
  return isDemoShowcaseAccount ? createDemoCyberpunkEconomyState(base) : base;
}

export function resolveStudioDefaultLightingIntensity(isDemoShowcaseAccount: boolean): number {
  return isDemoShowcaseAccount ? DEMO_CYBERPUNK_LIGHTING_INTENSITY : DEFAULT_LIGHTING_INTENSITY;
}

export function isMemberEconomySyncEligible(
  user: StudioEconomyUserLike | null | undefined,
  isDemoShowcaseAccount: boolean
): boolean {
  return Boolean(
    user &&
      Number(user.id) > 0 &&
      !user.isSampleDemo &&
      !user.isSiteDemo &&
      user.role !== 'site_demo' &&
      !isDemoShowcaseAccount
  );
}

export function computeShowFreeDrawBubble({
  freeDailyDrawAvailable,
  hasGarments,
  onboardingStatus,
}: {
  readonly freeDailyDrawAvailable: boolean;
  readonly hasGarments: boolean;
  readonly onboardingStatus?: string | null;
}): boolean {
  if (!freeDailyDrawAvailable || !hasGarments) return false;
  return !SUPPRESSED_FREE_DRAW_ONBOARDING_STATUSES.has(onboardingStatus ?? '');
}

export function applyDemoStageBackgroundEquip(
  prevState: StageEconomyState,
  bgId: string
): StageEconomyState {
  if (!prevState.unlockedIds.includes(bgId)) {
    return prevState;
  }
  return { ...prevState, equippedBackgroundId: bgId };
}

export function applyDemoStageLightingPatch(
  prevState: StageEconomyState,
  patch?: StageLightingPatch | null
): StageEconomyState {
  if (!patch) return prevState;
  return {
    ...prevState,
    ...(patch.lightingPreset !== undefined
      ? { lightingPreset: normalizeLightingPreset(patch.lightingPreset) }
      : {}),
    ...(patch.lightingIntensity !== undefined
      ? { lightingIntensity: clampLightingIntensity(patch.lightingIntensity) }
      : {}),
  };
}

export function formatStageEquippedToast(bgId: string, lang: string): string {
  const item = getStageBackgroundById(bgId);
  return tx(
    lang,
    `${item.tier}등급 '${item.nameKo}' 배경 적용됨`,
    `Equipped ${item.tier} · ${item.nameEn}`
  );
}

export function toStoreSingleDrawResult(outcome: GachaRollOutcome): StoreSingleDrawResult {
  return {
    ...outcome,
    drawnItem: outcome.background,
    isDuplicate: !outcome.isNewUnlock,
  };
}

function adoptAuthoritativeServerEconomy(
  remote: CloudEconomyRemoteState | null | undefined,
  latestVersionRef: MutableRefObject<number>,
  setEconomyState: Dispatch<SetStateAction<StageEconomyState>>,
  isCancelled: () => boolean = () => false
): void {
  if (!remote || isCancelled()) return;
  const reconciled = mergeRemoteEconomyState(loadStoredEconomyState(), remote);
  const saved = saveStoredEconomyState(reconciled);
  if (typeof saved.version === 'number') {
    latestVersionRef.current = saved.version;
  }
  if (!isCancelled()) setEconomyState(saved);
}

async function hydrateMemberEconomyFromCloud({
  isCancelled,
  hydratedRef,
  latestVersionRef,
  setEconomyState,
}: HydrateMemberEconomyParams): Promise<void> {
  try {
    const res = (await apiFetch('/user/economy')) as EconomyCloudResponse | null;
    const remote = res?.state || res?.economy;
    if (isCancelled()) return;
    if (remote) {
      const local = loadStoredEconomyState();
      const merged = mergeRemoteEconomyState(local, remote);
      const saved = saveStoredEconomyState(merged);
      latestVersionRef.current = saved.version ?? 0;
      if (!isCancelled()) setEconomyState(saved);
      if (shouldPushMergedEconomyToCloud(saved, remote)) {
        const payload = JSON.stringify(buildEconomyCloudPayload(saved, false));
        const seeded = (await apiFetch('/user/economy', {
          method: 'PUT',
          headers: { 'X-Silent-Permission-Check': '1' },
          body: payload,
        }).catch(() => null)) as EconomyCloudResponse | null;
        adoptAuthoritativeServerEconomy(
          seeded?.state || seeded?.economy,
          latestVersionRef,
          setEconomyState,
          isCancelled
        );
      }
    }
    hydratedRef.current = true;
  } catch {
    // Offline fallback keeps local state; hydrated stays false until next mount
  }
}

function useEconomyStorageAndDemoSync(isDemoShowcaseAccount: boolean) {
  const [economyState, setEconomyState] = useState<StageEconomyState>(() =>
    resolveInitialStudioEconomyState(isDemoShowcaseAccount)
  );
  const [trackedDemo, setTrackedDemo] = useState(isDemoShowcaseAccount);
  if (trackedDemo !== isDemoShowcaseAccount) {
    setTrackedDemo(isDemoShowcaseAccount);
    setEconomyState((prev) =>
      isDemoShowcaseAccount ? createDemoCyberpunkEconomyState(prev) : loadStoredEconomyState()
    );
  }

  useEffect(() => {
    const syncEconomy = (ev: Event) => {
      const detail = (ev as CustomEvent<StageEconomyState | undefined>).detail;
      const incoming = detail ?? loadStoredEconomyState();
      setEconomyState(
        isDemoShowcaseAccount ? createDemoCyberpunkEconomyState(incoming) : incoming
      );
    };
    window.addEventListener(ECONOMY_STATE_EVENT, syncEconomy);
    window.addEventListener('storage', syncEconomy);
    return () => {
      window.removeEventListener(ECONOMY_STATE_EVENT, syncEconomy);
      window.removeEventListener('storage', syncEconomy);
    };
  }, [isDemoShowcaseAccount]);

  return { economyState, setEconomyState };
}

function useEconomyCloudSync(
  isMemberEconomyAccount: boolean,
  userId: number | string | null | undefined,
  economyStateVersion: number | undefined,
  lang: string,
  showToast: ((message: string) => void) | undefined,
  setEconomyState: Dispatch<SetStateAction<StageEconomyState>>
) {
  const economyCloudHydratedRef = useRef(false);
  const latestVersionRef = useRef(economyStateVersion ?? 0);
  const queueEpochRef = useRef(0);
  const economyPutQueueRef = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    if (typeof economyStateVersion === 'number' && economyStateVersion > latestVersionRef.current) {
      latestVersionRef.current = economyStateVersion;
    }
  }, [economyStateVersion]);

  useEffect(() => {
    economyCloudHydratedRef.current = false;
    queueEpochRef.current += 1;
    if (!isMemberEconomyAccount) return undefined;
    let cancelled = false;
    economyPutQueueRef.current = economyPutQueueRef.current
      .then(() =>
        hydrateMemberEconomyFromCloud({
          isCancelled: () => cancelled,
          hydratedRef: economyCloudHydratedRef,
          latestVersionRef,
          setEconomyState,
        })
      )
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isMemberEconomyAccount, userId, setEconomyState]);

  const persistStudioEconomyChange = useCallback(
    (nextEconomy: StageEconomyState, txSpec?: EconomyTxPayloadSpec): StageEconomyState => {
      const prevSnapshot = loadStoredEconomyState();
      const saved = saveStoredEconomyState(nextEconomy);
      setEconomyState(saved);
      if (isMemberEconomyAccount && txSpec) {
        const txId = createEconomyTxId(txSpec.txType);
        const enqueuedEpoch = queueEpochRef.current;
        economyPutQueueRef.current = economyPutQueueRef.current
          .then(async () => {
            if (queueEpochRef.current !== enqueuedEpoch) return;
            try {
              const res = (await apiFetch('/user/economy/tx', {
                method: 'POST',
                body: JSON.stringify({
                  txId,
                  ...txSpec,
                  baseVersion: latestVersionRef.current,
                  ownedBackgroundIds: saved.unlockedIds,
                  ownedCounts: saved.ownedCounts,
                  guaranteedPrisms: saved.guaranteedPrisms,
                }),
              })) as EconomyCloudResponse | null;
              if (queueEpochRef.current !== enqueuedEpoch) return;
              adoptAuthoritativeServerEconomy(
                res?.state || res?.economy,
                latestVersionRef,
                setEconomyState
              );
            } catch (err) {
              if (queueEpochRef.current !== enqueuedEpoch) return;
              queueEpochRef.current += 1;
              const conflict = err as { status?: number; data?: EconomyCloudResponse };
              const authoritative = conflict?.data?.state || conflict?.data?.economy;
              if (conflict?.status === 409 && authoritative) {
                adoptAuthoritativeServerEconomy(authoritative, latestVersionRef, setEconomyState);
                return;
              }
              const rolledBack = saveStoredEconomyState(prevSnapshot);
              setEconomyState(rolledBack);
              showToast?.(
                tx(
                  lang,
                  '네트워크 연결 후 다시 시도해 주세요.',
                  'Please reconnect and try again.'
                )
              );
            }
          })
          .catch(() => {});
      }
      return saved;
    },
    [isMemberEconomyAccount, lang, showToast, setEconomyState]
  );

  return { persistStudioEconomyChange };
}

function useStudioStageEquipActions({
  isDemoShowcaseAccount,
  lang,
  showToast,
  setEconomyState,
}: EquipActionParams) {
  const handleSelectStageBackground = useCallback(
    (bgId: string) => {
      if (isDemoShowcaseAccount) {
        setEconomyState((prev) => applyDemoStageBackgroundEquip(prev, bgId));
      } else {
        const next = equipStageBackground(bgId);
        setEconomyState(next);
      }
      showToast?.(formatStageEquippedToast(bgId, lang));
    },
    [isDemoShowcaseAccount, lang, showToast, setEconomyState]
  );

  const handleUpdateStageLighting = useCallback(
    (patch: StageLightingPatch) => {
      if (isDemoShowcaseAccount) {
        setEconomyState((prev) => applyDemoStageLightingPatch(prev, patch));
        return;
      }
      const next = updateStageLightingSettings(patch);
      setEconomyState(next);
    },
    [isDemoShowcaseAccount, setEconomyState]
  );

  return { handleSelectStageBackground, handleUpdateStageLighting };
}

function useStudioEconomyGachaActions(
  economyState: StageEconomyState,
  persistStudioEconomyChange: (
    nextEconomy: StageEconomyState,
    txSpec?: EconomyTxPayloadSpec
  ) => StageEconomyState
) {
  const handlePerformStoreDraw = useCallback((): StoreSingleDrawResult => {
    const todayKey = getLocalDateKey();
    const outcome = rollBackgroundGacha(economyState, todayKey);
    if (outcome.ok) {
      persistStudioEconomyChange(outcome.nextState, {
        txType: 'gacha_draw',
        usedFreeDraw: outcome.usedFreeDraw,
        eventDate: todayKey,
      });
    }
    return toStoreSingleDrawResult(outcome);
  }, [economyState, persistStudioEconomyChange]);

  const handlePerformStoreMultiDraw = useCallback((): MultiGachaRollOutcome => {
    const outcome = rollBackgroundGachaMulti(economyState, STORE_MULTI_DRAW_COUNT);
    if (outcome.ok) {
      persistStudioEconomyChange(outcome.nextState, {
        txType: 'gacha_multi_draw',
        drawCount: outcome.count,
      });
    }
    return outcome;
  }, [economyState, persistStudioEconomyChange]);

  const handleConsumeGuaranteedPrism = useCallback(
    (prismTier: GuaranteedPrismTier): StoreSingleDrawResult => {
      const outcome = consumeGuaranteedPrism(economyState, prismTier);
      if (outcome.ok) {
        persistStudioEconomyChange(outcome.nextState, {
          txType: 'prism_draw',
          prismTier,
        });
      }
      return toStoreSingleDrawResult(outcome);
    },
    [economyState, persistStudioEconomyChange]
  );

  return {
    handlePerformStoreDraw,
    handlePerformStoreMultiDraw,
    handleConsumeGuaranteedPrism,
  };
}

function useStudioStageModalControls(
  user: StudioEconomyUserLike | null | undefined,
  onRequestPremiumFeature?: (featureKey: string, onUnlocked: () => void) => void
) {
  const [bgPickerOpen, setBgPickerOpen] = useState(false);
  const [storeOpen, setStoreOpen] = useState(false);

  const handleOpenBackgroundPicker = useCallback(() => {
    if (!guardUserPermission(user, 'btn:outfits:stage_bg')) return;
    if (onRequestPremiumFeature) {
      onRequestPremiumFeature('place_backdrop', () => setBgPickerOpen(true));
      return;
    }
    setBgPickerOpen(true);
  }, [user, onRequestPremiumFeature]);

  const handleCloseBgPicker = useCallback(() => setBgPickerOpen(false), []);

  const handleOpenStoreFromHeader = useCallback(() => {
    if (!guardUserPermission(user, 'btn:outfits:store')) return;
    triggerHaptic('selection');
    setStoreOpen(true);
  }, [user]);

  const handleOpenStoreFromBgPicker = useCallback(() => {
    if (!guardUserPermission(user, 'btn:outfits:store')) return;
    setStoreOpen(true);
  }, [user]);

  const handleCloseStore = useCallback(() => setStoreOpen(false), []);

  return {
    bgPickerOpen,
    storeOpen,
    handleOpenBackgroundPicker,
    handleCloseBgPicker,
    handleOpenStoreFromHeader,
    handleOpenStoreFromBgPicker,
    handleCloseStore,
  };
}

export function useStudioStageEconomy({
  user,
  isDemoShowcaseAccount,
  hasGarments,
  lang = 'ko',
  showToast,
  onRequestPremiumFeature,
}: UseStudioStageEconomyOptions): UseStudioStageEconomyResult {
  const { economyState, setEconomyState } = useEconomyStorageAndDemoSync(isDemoShowcaseAccount);
  const isMemberEconomyAccount = isMemberEconomySyncEligible(user, isDemoShowcaseAccount);
  const { persistStudioEconomyChange } = useEconomyCloudSync(
    isMemberEconomyAccount,
    user?.id,
    economyState.version,
    lang,
    showToast,
    setEconomyState
  );
  const equipActions = useStudioStageEquipActions({
    isDemoShowcaseAccount,
    lang,
    showToast,
    setEconomyState,
  });
  const gachaActions = useStudioEconomyGachaActions(economyState, persistStudioEconomyChange);
  const modalControls = useStudioStageModalControls(user, onRequestPremiumFeature);

  const freeDailyDrawAvailable = hasFreeDailyDrawRemaining(economyState, getLocalDateKey());
  const equippedStageBg = useMemo(
    () => getStageBackgroundById(economyState?.equippedBackgroundId),
    [economyState?.equippedBackgroundId]
  );

  return {
    economyState,
    equippedStageBg,
    isEquippedStageOutdoor: Boolean(equippedStageBg.isOutdoor),
    freeDailyDrawAvailable,
    showFreeDrawBubble: computeShowFreeDrawBubble({
      freeDailyDrawAvailable,
      hasGarments,
      onboardingStatus: user?.onboarding?.status,
    }),
    defaultLightingIntensity: resolveStudioDefaultLightingIntensity(isDemoShowcaseAccount),
    ...modalControls,
    ...equipActions,
    ...gachaActions,
  };
}
