import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import {
  getCurrentDeviceMemberId,
  matchesExpectedDeviceOwner,
  normalizeDeviceMemberId,
} from '../../services/deviceOwner.ts';
import {
  buildEconomyCloudPayload,
  createEconomyTxId,
  mergeRemoteEconomyState,
  shouldPushMergedEconomyToCloud,
  type CloudEconomyRemoteState,
} from '../../services/economyCloudSync.ts';
import { guardUserPermission } from '../../utils/accessControl.ts';
import { apiFetch, type ApiRequestOptions } from '../../utils/api.ts';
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
  hasOwnedStoredEconomyState,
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
  SaveStoredEconomyOptions,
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

export type EconomyTxStatus = 'local' | 'accepted' | 'refused' | 'unreachable';

export interface StoreDrawErrorFields {
  readonly txStatus?: EconomyTxStatus;
  readonly errorCode?: string;
  readonly errorMessage?: string;
}

export interface StoreSingleDrawResult extends GachaRollOutcome, StoreDrawErrorFields {
  readonly drawnItem: StageBackgroundItem;
  readonly isDuplicate: boolean;
}

export interface StoreMultiDrawResult extends MultiGachaRollOutcome, StoreDrawErrorFields {}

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
  readonly economyTxPending: boolean;
  readonly handleOpenBackgroundPicker: () => void;
  readonly handleCloseBgPicker: () => void;
  readonly handleOpenStoreFromHeader: () => void;
  readonly handleOpenStoreFromBgPicker: () => void;
  readonly handleCloseStore: () => void;
  readonly handleSelectStageBackground: (bgId: string) => void;
  readonly handleUpdateStageLighting: (patch: StageLightingPatch) => void;
  readonly handlePerformStoreDraw: () => StoreSingleDrawResult | Promise<StoreSingleDrawResult | null> | null;
  readonly handlePerformStoreMultiDraw: () => StoreMultiDrawResult | Promise<StoreMultiDrawResult | null> | null;
  readonly handleConsumeGuaranteedPrism: (prismTier: GuaranteedPrismTier) => StoreSingleDrawResult | Promise<StoreSingleDrawResult | null> | null;
}

interface EconomyCloudResponse {
  readonly ok?: boolean;
  readonly code?: string;
  readonly state?: CloudEconomyRemoteState | null;
  readonly economy?: CloudEconomyRemoteState | null;
  readonly _fromOfflineCache?: boolean; readonly offlineQueued?: boolean;
}

interface EconomyTxPayloadSpec {
  readonly txType: 'gacha_draw' | 'gacha_multi_draw' | 'prism_draw';
  readonly usedFreeDraw?: boolean;
  readonly eventDate?: string;
  readonly drawCount?: number;
  readonly prismTier?: GuaranteedPrismTier;
}

export interface EconomyTxExecutionDeps {
  readonly requestTx: (body: string) => Promise<EconomyCloudResponse | null>;
  readonly loadState: () => StageEconomyState;
  readonly saveState: (state: StageEconomyState, options?: SaveStoredEconomyOptions) => StageEconomyState | null;
  readonly setEconomyState: Dispatch<SetStateAction<StageEconomyState>>;
  readonly latestVersionRef: MutableRefObject<number>;
  readonly queueEpochRef: MutableRefObject<number>;
  readonly enqueuedEpoch: number;
  readonly expectedOwnerId?: string;
  readonly lang: string;
  readonly showToast?: (message: string) => void;
}
export type EconomyTxExecutionResult =
  | { readonly ok: true; readonly txStatus: 'accepted'; readonly state: StageEconomyState; readonly errorCode?: undefined; readonly errorMessage?: undefined }
  | { readonly ok: false; readonly txStatus: 'refused' | 'unreachable'; readonly state: StageEconomyState; readonly errorCode?: string; readonly errorMessage?: string };

interface HydrateMemberEconomyParams {
  readonly isCancelled: () => boolean;
  readonly expectedOwnerId: string;
  readonly hydratedRef: MutableRefObject<boolean>;
  readonly latestVersionRef: MutableRefObject<number>;
  readonly setEconomyState: Dispatch<SetStateAction<StageEconomyState>>;
  readonly requestApi?: (path: string, init?: ApiRequestOptions) => Promise<unknown>;
}

interface EquipActionParams {
  readonly isDemoShowcaseAccount: boolean;
  readonly economyState: StageEconomyState;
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

export function didStageBackgroundEquipChange(
  prevState: StageEconomyState,
  nextState: StageEconomyState,
  bgId: string
): boolean {
  return nextState.equippedBackgroundId === bgId && prevState.equippedBackgroundId !== bgId;
}

export function formatStageEquippedToast(bgId: string, lang: string): string {
  const item = getStageBackgroundById(bgId);
  return tx(
    lang,
    `${item.tier}등급 '${item.nameKo}' 배경 적용됨`,
    `Equipped ${item.tier} · ${item.nameEn}`
  );
}

export function formatEconomyTxErrorMessage(txStatus: 'refused' | 'unreachable', lang: string): string {
  return txStatus === 'unreachable'
    ? tx(lang, '서버에 연결하지 못해 결과를 확인하지 못했어요. 연결을 확인한 뒤 다시 시도해 주세요.', 'Could not reach the server to confirm this result. Please check your connection and try again.')
    : tx(lang, '서버가 요청을 받아들이지 않아 아무것도 쓰지 않았어요. 최신 상태로 되돌렸어요.', 'The server did not accept this request, so nothing was used. Your state has been restored to the server state.');
}

export function toStoreSingleDrawResult(outcome: GachaRollOutcome): StoreSingleDrawResult {
  return {
    ...outcome,
    drawnItem: outcome.background,
    isDuplicate: !outcome.isNewUnlock,
  };
}

function isUnreachableEconomyError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return true;
  const c = err as { status?: number; isBackendUnavailable?: boolean; isTimeout?: boolean };
  return !c.status || Boolean(c.isBackendUnavailable) || Boolean(c.isTimeout);
}

type EconomyStorageIO = {
  readonly loadState: () => StageEconomyState;
  readonly saveState: (state: StageEconomyState, options?: SaveStoredEconomyOptions) => StageEconomyState | null;
};
const DEFAULT_ECONOMY_STORAGE: EconomyStorageIO = { loadState: loadStoredEconomyState, saveState: saveStoredEconomyState };
const isOfflineEconomyAnswer = (r: EconomyCloudResponse | null | undefined): boolean => r?._fromOfflineCache === true || r?.offlineQueued === true || (r?.state || r?.economy)?._fromOfflineCache === true;

function adoptAuthoritativeServerEconomy(
  remote: CloudEconomyRemoteState | null | undefined,
  latestVersionRef: MutableRefObject<number>,
  setEconomyState: Dispatch<SetStateAction<StageEconomyState>>,
  isCancelled: () => boolean = () => false,
  storage: EconomyStorageIO = DEFAULT_ECONOMY_STORAGE,
  expectedOwnerId?: string
): StageEconomyState {
  const fallback = storage.loadState();
  if (!remote || remote._fromOfflineCache || isCancelled() || !matchesExpectedDeviceOwner(expectedOwnerId)) {
    return fallback;
  }
  const saved = storage.saveState(
    mergeRemoteEconomyState(fallback, remote),
    expectedOwnerId !== undefined ? { expectedOwnerId } : undefined
  );
  if (!saved || isCancelled() || !matchesExpectedDeviceOwner(expectedOwnerId)) {
    return fallback;
  }
  if (typeof saved.version === 'number') latestVersionRef.current = saved.version;
  setEconomyState(saved);
  return saved;
}

function restoreEconomySnapshot(
  snapshot: StageEconomyState,
  saveState: EconomyStorageIO['saveState'],
  setEconomyState: Dispatch<SetStateAction<StageEconomyState>>,
  expectedOwnerId?: string
): StageEconomyState {
  if (!matchesExpectedDeviceOwner(expectedOwnerId)) return snapshot;
  const rolledBack = saveState(snapshot, expectedOwnerId !== undefined ? { expectedOwnerId } : undefined);
  if (!rolledBack || !matchesExpectedDeviceOwner(expectedOwnerId)) return snapshot;
  setEconomyState(rolledBack);
  return rolledBack;
}

function failEconomyTx(deps: EconomyTxExecutionDeps, txStatus: 'refused' | 'unreachable', state: StageEconomyState, errorCode?: string, notify = true): EconomyTxExecutionResult {
  const errorMessage = formatEconomyTxErrorMessage(txStatus, deps.lang);
  if (notify) deps.showToast?.(errorMessage);
  return { ok: false, txStatus, state, ...(errorCode ? { errorCode } : {}), errorMessage };
}

function revertEconomyTx(deps: EconomyTxExecutionDeps, prevSnapshot: StageEconomyState, authoritative: CloudEconomyRemoteState | null | undefined): StageEconomyState {
  return authoritative
    ? adoptAuthoritativeServerEconomy(authoritative, deps.latestVersionRef, deps.setEconomyState, () => false, { loadState: deps.loadState, saveState: deps.saveState }, deps.expectedOwnerId)
    : restoreEconomySnapshot(prevSnapshot, deps.saveState, deps.setEconomyState, deps.expectedOwnerId);
}

export async function executeMemberEconomyTx(nextEconomy: StageEconomyState, txSpec: EconomyTxPayloadSpec, deps: EconomyTxExecutionDeps): Promise<EconomyTxExecutionResult> {
  const prevSnapshot = deps.loadState();
  if (deps.queueEpochRef.current !== deps.enqueuedEpoch || !matchesExpectedDeviceOwner(deps.expectedOwnerId)) {
    return failEconomyTx(deps, 'refused', prevSnapshot, 'ECONOMY_QUEUE_CANCELLED', false);
  }
  const txId = createEconomyTxId(txSpec.txType);
  try {
    const res = await deps.requestTx(JSON.stringify({ txId, ...txSpec, baseVersion: deps.latestVersionRef.current, ownedBackgroundIds: nextEconomy.unlockedIds, ownedCounts: nextEconomy.ownedCounts, guaranteedPrisms: nextEconomy.guaranteedPrisms }));
    if (deps.queueEpochRef.current !== deps.enqueuedEpoch || !matchesExpectedDeviceOwner(deps.expectedOwnerId)) {
      return failEconomyTx(deps, 'refused', deps.loadState(), 'ECONOMY_QUEUE_CANCELLED', false);
    }
    const offline = isOfflineEconomyAnswer(res);
    // Only an explicit yes with the server's own state counts as accepted.
    if (offline || res?.ok !== true || !(res?.state || res?.economy)) {
      deps.queueEpochRef.current += 1;
      return failEconomyTx(deps, !offline && res?.ok === false ? 'refused' : 'unreachable', offline ? prevSnapshot : revertEconomyTx(deps, prevSnapshot, res?.state || res?.economy), !offline && res?.code ? String(res.code) : undefined);
    }
    const saved = adoptAuthoritativeServerEconomy(res?.state || res?.economy, deps.latestVersionRef, deps.setEconomyState, () => false, { loadState: deps.loadState, saveState: deps.saveState }, deps.expectedOwnerId);
    return { ok: true, txStatus: 'accepted', state: saved };
  } catch (err) {
    if (deps.queueEpochRef.current !== deps.enqueuedEpoch || !matchesExpectedDeviceOwner(deps.expectedOwnerId)) {
      return failEconomyTx(deps, 'refused', deps.loadState(), 'ECONOMY_QUEUE_CANCELLED', false);
    }
    deps.queueEpochRef.current += 1;
    const conflict = err as { status?: number; data?: EconomyCloudResponse };
    const offline = isOfflineEconomyAnswer(conflict?.data);
    const unreachable = offline || isUnreachableEconomyError(err);
    return failEconomyTx(deps, unreachable ? 'unreachable' : 'refused', offline ? prevSnapshot : revertEconomyTx(deps, prevSnapshot, !unreachable ? conflict?.data?.state || conflict?.data?.economy : undefined), !offline && conflict?.data?.code ? String(conflict.data.code) : undefined);
  }
}

export async function hydrateMemberEconomyFromCloud({
  isCancelled,
  expectedOwnerId,
  hydratedRef,
  latestVersionRef,
  setEconomyState,
  requestApi = apiFetch,
}: HydrateMemberEconomyParams): Promise<void> {
  const isStale = () => isCancelled() || !matchesExpectedDeviceOwner(expectedOwnerId);
  if (isStale()) return;
  try {
    const res = (await requestApi('/user/economy')) as EconomyCloudResponse | null;
    if (isStale() || isOfflineEconomyAnswer(res)) return;
    const remote = res?.state || res?.economy;
    if (remote) {
      const hasOwnedLocal = hasOwnedStoredEconomyState();
      const local = loadStoredEconomyState();
      const merged = mergeRemoteEconomyState(local, remote);
      const shouldSeed = shouldPushMergedEconomyToCloud(merged, remote) && hasOwnedLocal;
      if (!remote.synced && !shouldSeed) {
        latestVersionRef.current = merged.version ?? 0;
        setEconomyState(merged);
      } else {
        const saved = saveStoredEconomyState(merged, { expectedOwnerId });
        if (!saved || isStale()) return;
        latestVersionRef.current = saved.version ?? 0;
        setEconomyState(saved);
        if (shouldSeed) {
          const payload = JSON.stringify(buildEconomyCloudPayload(saved, false));
          const seeded = (await requestApi('/user/economy', {
            method: 'PUT',
            headers: { 'X-Silent-Permission-Check': '1' },
            body: payload,
          }).catch(() => null)) as EconomyCloudResponse | null;
          if (isStale() || isOfflineEconomyAnswer(seeded)) return;
          adoptAuthoritativeServerEconomy(
            seeded?.state || seeded?.economy,
            latestVersionRef,
            setEconomyState,
            isStale,
            DEFAULT_ECONOMY_STORAGE,
            expectedOwnerId
          );
        }
      }
    }
    if (!isStale()) hydratedRef.current = true;
  } catch {
    // Offline fallback keeps local state; hydrated stays false until next mount
  }
}

function useEconomyStorageAndDemoSync(
  isDemoShowcaseAccount: boolean,
  accountKey: string
) {
  const [economyState, setEconomyState] = useState<StageEconomyState>(() =>
    resolveInitialStudioEconomyState(isDemoShowcaseAccount)
  );
  const currentKey = `${isDemoShowcaseAccount}:${accountKey}`;
  const [trackedKey, setTrackedKey] = useState(currentKey);
  if (trackedKey !== currentKey) {
    setTrackedKey(currentKey);
    setEconomyState(resolveInitialStudioEconomyState(isDemoShowcaseAccount));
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
  const txInFlightRef = useRef(false);
  const txRunIdRef = useRef(0);
  const [txPending, setTxPending] = useState(false);

  const accountKey = `${isMemberEconomyAccount}:${String(userId ?? '')}`;
  const [trackedAccountKey, setTrackedAccountKey] = useState(accountKey);
  if (trackedAccountKey !== accountKey) {
    setTrackedAccountKey(accountKey);
    setTxPending(false);
  }

  useEffect(() => {
    if (typeof economyStateVersion === 'number' && economyStateVersion > latestVersionRef.current) {
      latestVersionRef.current = economyStateVersion;
    }
  }, [economyStateVersion]);

  useEffect(() => {
    economyCloudHydratedRef.current = false;
    latestVersionRef.current = loadStoredEconomyState().version ?? 0;
    queueEpochRef.current += 1;
    txRunIdRef.current += 1;
    txInFlightRef.current = false;
    if (!isMemberEconomyAccount) return undefined;
    const expectedOwnerId = normalizeDeviceMemberId(userId) || getCurrentDeviceMemberId();
    let cancelled = false;
    economyPutQueueRef.current = economyPutQueueRef.current
      .then(() =>
        hydrateMemberEconomyFromCloud({
          isCancelled: () => cancelled,
          expectedOwnerId,
          hydratedRef: economyCloudHydratedRef,
          latestVersionRef,
          setEconomyState,
        })
      )
      .catch(() => {});
    return () => {
      cancelled = true;
      // A late answer must not write to the device after leaving the studio or changing the account.
      queueEpochRef.current += 1;
    };
  }, [isMemberEconomyAccount, userId, setEconomyState]);

  const saveLocalEconomyChange = useCallback(
    (nextEconomy: StageEconomyState): StageEconomyState => {
      const expectedOwnerId = getCurrentDeviceMemberId();
      const saved = saveStoredEconomyState(nextEconomy, { expectedOwnerId });
      if (!saved) return nextEconomy;
      setEconomyState(saved);
      return saved;
    },
    [setEconomyState]
  );

  const commitMemberEconomyTx = useCallback(
    <TOutcome extends { ok: boolean; nextState: StageEconomyState }>(
      computeOutcome: (baseState: StageEconomyState) => {
        outcome: TOutcome;
        txSpec?: EconomyTxPayloadSpec;
      }
    ): Promise<EconomyTxExecutionResult & { outcome: TOutcome }> | null => {
      if (txInFlightRef.current) return null;
      const myRunId = txRunIdRef.current + 1;
      txRunIdRef.current = myRunId;
      txInFlightRef.current = true;
      setTxPending(true);
      const enqueuedEpoch = queueEpochRef.current;
      const expectedOwnerId = normalizeDeviceMemberId(userId) || getCurrentDeviceMemberId();

      const job = economyPutQueueRef.current.then(async () => {
        const baseState = loadStoredEconomyState();
        if (queueEpochRef.current !== enqueuedEpoch || !matchesExpectedDeviceOwner(expectedOwnerId)) {
          return {
            ok: false as const,
            txStatus: 'refused' as const,
            state: baseState,
            outcome: computeOutcome(baseState).outcome,
            errorCode: 'ECONOMY_QUEUE_CANCELLED',
            errorMessage: formatEconomyTxErrorMessage('refused', lang),
          };
        }
        const { outcome, txSpec } = computeOutcome(baseState);
        if (!outcome.ok || !txSpec) {
          const errorMessage = formatEconomyTxErrorMessage('refused', lang);
          showToast?.(errorMessage);
          return {
            ok: false as const,
            txStatus: 'refused' as const,
            state: baseState,
            outcome,
            errorMessage,
          };
        }
        const txResult = await executeMemberEconomyTx(outcome.nextState, txSpec, {
          requestTx: (body) =>
            apiFetch('/user/economy/tx', {
              method: 'POST',
              body,
            }) as Promise<EconomyCloudResponse | null>,
          loadState: loadStoredEconomyState,
          saveState: saveStoredEconomyState,
          setEconomyState,
          latestVersionRef,
          queueEpochRef,
          enqueuedEpoch,
          expectedOwnerId,
          lang,
          showToast,
        });
        return { ...txResult, outcome };
      });

      economyPutQueueRef.current = job.catch(() => {});
      return job.finally(() => {
        if (txRunIdRef.current === myRunId) {
          txInFlightRef.current = false;
          setTxPending(false);
        }
      });
    },
    [lang, showToast, setEconomyState, userId]
  );

  return { txPending, saveLocalEconomyChange, commitMemberEconomyTx };
}

function useStudioStageEquipActions({
  isDemoShowcaseAccount,
  economyState,
  lang,
  showToast,
  setEconomyState,
}: EquipActionParams) {
  const economyStateRef = useRef(economyState);
  useEffect(() => {
    economyStateRef.current = economyState;
  }, [economyState]);

  const handleSelectStageBackground = useCallback(
    (bgId: string) => {
      if (isDemoShowcaseAccount) {
        const prev = economyStateRef.current;
        const next = applyDemoStageBackgroundEquip(prev, bgId);
        if (didStageBackgroundEquipChange(prev, next, bgId)) {
          economyStateRef.current = next;
          setEconomyState(next);
          showToast?.(formatStageEquippedToast(bgId, lang));
        }
        return;
      }
      const prev = loadStoredEconomyState();
      const next = equipStageBackground(bgId);
      setEconomyState(next);
      if (didStageBackgroundEquipChange(prev, next, bgId)) {
        showToast?.(formatStageEquippedToast(bgId, lang));
      }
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

function toFailedSingleResult(outcome: GachaRollOutcome, state: StageEconomyState, txStatus: 'refused' | 'unreachable', errorCode?: string, errorMessage?: string): StoreSingleDrawResult {
  return { ...toStoreSingleDrawResult({ ...outcome, ok: false, nextState: state }), txStatus, ...(errorCode ? { errorCode } : {}), ...(errorMessage ? { errorMessage } : {}) };
}

function toFailedMultiResult(outcome: MultiGachaRollOutcome, state: StageEconomyState, txStatus: 'refused' | 'unreachable', errorCode?: string, errorMessage?: string): StoreMultiDrawResult {
  return { ...outcome, ok: false, results: [], highlightOutcome: null, craftedPrismsSummary: { B: 0, A: 0, S: 0 }, newUnlockCount: 0, nextState: state, txStatus, ...(errorCode ? { errorCode } : {}), ...(errorMessage ? { errorMessage } : {}) };
}

type CommitMemberEconomyTxFn = <TOutcome extends { ok: boolean; nextState: StageEconomyState }>(
  computeOutcome: (baseState: StageEconomyState) => { outcome: TOutcome; txSpec?: EconomyTxPayloadSpec }
) => Promise<EconomyTxExecutionResult & { outcome: TOutcome }> | null;

function useStudioEconomyGachaActions(
  economyState: StageEconomyState,
  isMemberEconomyAccount: boolean,
  saveLocalEconomyChange: (nextEconomy: StageEconomyState) => StageEconomyState,
  commitMemberEconomyTx: CommitMemberEconomyTxFn
) {
  const runGachaAction = useCallback(
    <TOutcome extends { ok: boolean; nextState: StageEconomyState }, TResult>(
      roll: (base: StageEconomyState) => { outcome: TOutcome; txSpec?: EconomyTxPayloadSpec },
      toOk: (outcome: TOutcome, state: StageEconomyState, txStatus: 'local' | 'accepted') => TResult,
      toRaw: (outcome: TOutcome) => TResult,
      toFail: (outcome: TOutcome, state: StageEconomyState, txStatus: 'refused' | 'unreachable', errorCode?: string, errorMessage?: string) => TResult
    ): TResult | Promise<TResult | null> | null => {
      if (!isMemberEconomyAccount) {
        const { outcome } = roll(economyState);
        return outcome.ok ? toOk(outcome, saveLocalEconomyChange(outcome.nextState), 'local') : toRaw(outcome);
      }
      const pending = commitMemberEconomyTx(roll);
      return pending
        ? pending.then((r) =>
            r.txStatus === 'accepted'
              ? toOk(r.outcome, r.state, 'accepted')
              : toFail(r.outcome, r.state, r.txStatus, r.errorCode, r.errorMessage)
          )
        : null;
    },
    [economyState, isMemberEconomyAccount, saveLocalEconomyChange, commitMemberEconomyTx]
  );

  const mapSingleOk = (o: GachaRollOutcome, s: StageEconomyState, txStatus: 'local' | 'accepted'): StoreSingleDrawResult => ({ ...toStoreSingleDrawResult({ ...o, nextState: s }), txStatus });
  const handlePerformStoreDraw = useCallback(() => {
    const todayKey = getLocalDateKey();
    return runGachaAction((base) => {
      const outcome = rollBackgroundGacha(base, todayKey);
      return { outcome, txSpec: outcome.ok ? { txType: 'gacha_draw', usedFreeDraw: outcome.usedFreeDraw, eventDate: todayKey } : undefined };
    }, mapSingleOk, toStoreSingleDrawResult, toFailedSingleResult);
  }, [runGachaAction]);
  const handlePerformStoreMultiDraw = useCallback(() =>
    runGachaAction((base) => {
      const outcome = rollBackgroundGachaMulti(base, STORE_MULTI_DRAW_COUNT);
      return { outcome, txSpec: outcome.ok ? { txType: 'gacha_multi_draw', drawCount: outcome.count } : undefined };
    }, (o, s, txStatus): StoreMultiDrawResult => ({ ...o, nextState: s, txStatus }), (o): StoreMultiDrawResult => o, toFailedMultiResult),
  [runGachaAction]);
  const handleConsumeGuaranteedPrism = useCallback((prismTier: GuaranteedPrismTier) =>
    runGachaAction((base) => {
      const outcome = consumeGuaranteedPrism(base, prismTier);
      return { outcome, txSpec: outcome.ok ? { txType: 'prism_draw', prismTier } : undefined };
    }, mapSingleOk, toStoreSingleDrawResult, toFailedSingleResult),
  [runGachaAction]);

  return { handlePerformStoreDraw, handlePerformStoreMultiDraw, handleConsumeGuaranteedPrism };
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
  const isMemberEconomyAccount = isMemberEconomySyncEligible(user, isDemoShowcaseAccount);
  const accountKey = `${isMemberEconomyAccount}:${String(user?.id ?? '')}`;
  const { economyState, setEconomyState } = useEconomyStorageAndDemoSync(
    isDemoShowcaseAccount,
    accountKey
  );
  const { txPending, saveLocalEconomyChange, commitMemberEconomyTx } = useEconomyCloudSync(
    isMemberEconomyAccount,
    user?.id,
    economyState.version,
    lang,
    showToast,
    setEconomyState
  );
  const equipActions = useStudioStageEquipActions({
    isDemoShowcaseAccount,
    economyState,
    lang,
    showToast,
    setEconomyState,
  });
  const gachaActions = useStudioEconomyGachaActions(
    economyState,
    isMemberEconomyAccount,
    saveLocalEconomyChange,
    commitMemberEconomyTx
  );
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
    economyTxPending: txPending,
    ...modalControls,
    ...equipActions,
    ...gachaActions,
  };
}
