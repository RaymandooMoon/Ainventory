import { useEffect, useMemo, useState } from 'react';
import '../devHq.css';
import './execSuiteSlice.css';
import type { RoomId } from './boardroomSceneData.ts';
import { type ExecLiveActorState, type SliceCameraPreset } from './execSuiteRenderer.ts';
import { type AinTalkRoomId } from '../AinTalkWidget.tsx';
import { BOARD_ACTIVITY_COPY } from '../devHqCopy.ts';
import type { DevHqLocale, SimDialogueEntry } from '../devHqTypes.ts';
import { computePublicKeyCounts } from './devLiveBoardModel.ts';
import { formatWaitingWorkItems, summarizeIntegrationChecks } from './sourcedCount.ts';
import { PACK_PRESETS, BOARDROOM_PRESETS } from './execSliceShared.ts';
import { resolveOfficeIsNoir } from './officeSkins.ts';
import type { useSliceCoreState } from './execSliceCoreState.ts';
import type { useSliceLiveEffects } from './execSliceLiveEffects.ts';

/** HH:MM for the HQ badge: Seoul time for the Seoul office, the viewer's own time elsewhere. */
export function formatHqClock(nowMs: number, cityKey?: string | null): string {
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...(cityKey === 'seoul' ? { timeZone: 'Asia/Seoul' } : {}),
  }).format(nowMs);
}

const BOARDROOM_PRESET_LABELS_EN: Partial<Record<SliceCameraPreset, string>> = {
  ALL: 'All',
  TABLE: 'Table',
  OLED: 'OLED wall',
  WINDOW: 'Window · Curtains',
  DOOR: 'Door',
};

/** Derived view values and small UI handlers. */
export function useSliceViewModel(
  s: ReturnType<typeof useSliceCoreState> & ReturnType<typeof useSliceLiveEffects>,
) {
  const {
    ctrlRef,
    pack,
    activePackKey,
    activeRoomId,
    setActiveRoomId,
    solarHour,
    officeSkinId,
    curtainsClosed,
    setCurtainsClosed,
    setLightsMode,
    setPreset,
    setRightDrawer,
    selected,
    setSelected,
    snapshot,
    commands,
    integrations,
    setLatestHeadline,
    loadPackByKeyOrUrl,
  } = s;
  const locale: DevHqLocale = new URLSearchParams(window.location.search).get('lang') === 'en' ? 'en' : 'ko';
  const en = locale === 'en';
  const isNoir = resolveOfficeIsNoir(solarHour, officeSkinId);
  const execPresets = useMemo<readonly { key: SliceCameraPreset; label: string }[]>(() => {
    const ceoNick = pack.agents.find((a) => a.id === 'exec-ceo')?.nickname || 'Anchor';
    const aroNick = pack.agents.find((a) => a.id === 'exec-aro')?.nickname || 'Mirror';
    const ctoNick = pack.agents.find((a) => a.id === 'exec-cto')?.nickname || 'Forge';
    return [
      { key: 'ALL', label: en ? 'All' : '전체' },
      { key: 'CEO', label: ceoNick },
      { key: 'ARO', label: aroNick },
      { key: 'CTO', label: ctoNick },
      { key: 'WINDOW', label: en ? 'Window · Curtains' : '창문·커튼' },
      { key: 'DOOR', label: en ? 'Door' : '자동문' },
      { key: 'ESPRESSO', label: en ? 'Coffee bar' : '커피바' },
    ];
  }, [pack.agents, en]);

  const activePresets = useMemo(
    () =>
      activeRoomId === 'boardroom-suite'
        ? en
          ? BOARDROOM_PRESETS.map((p) => ({ ...p, label: BOARDROOM_PRESET_LABELS_EN[p.key] ?? p.label }))
          : BOARDROOM_PRESETS
        : execPresets,
    [activeRoomId, en, execPresets],
  );
  const execCount = snapshot?.roomCounts['exec-suite'] ?? 3;
  const boardroomCount = snapshot?.roomCounts['boardroom-suite'] ?? 1;

  const handleSwitchRoom = (roomId: RoomId) => {
    setActiveRoomId(roomId);
    setPreset('ALL');
    ctrlRef.current?.setActiveRoom(roomId);
    // Clear stale inspector if selected executive is in the other room!
    if (selected && snapshot) {
      const live = snapshot.actors.find((a) => a.id === selected.id);
      if (live && live.roomId !== roomId) {
        setSelected(null);
      }
    }
  };

  const handlePreset = (next: SliceCameraPreset) => {
    setPreset(next);
    ctrlRef.current?.focusPreset(next);
    if (next === 'CEO' || next === 'ARO' || next === 'CTO') {
      const targetId = next === 'CEO' ? 'exec-ceo' : next === 'ARO' ? 'exec-aro' : 'exec-cto';
      const found = snapshot?.actors.find((a) => a.id === targetId);
      if (found) {
        setSelected(found);
        if (typeof window !== 'undefined' && window.innerWidth < 960) {
          setRightDrawer('none');
        }
      }
    }
  };

  const ainTalkApiBasePath = useMemo(() => {
    const tid = encodeURIComponent(pack.tenant.tenantId || 'invtry-hq');
    return `/api/office-platform/v1/tenants/${tid}/ain-talk`;
  }, [pack.tenant.tenantId]);

  const ainTalkSimDialogues = useMemo<SimDialogueEntry[]>(() => {
    const logs = snapshot?.logs ?? [];
    return logs.slice(0, 12).map((entry, idx) => {
      const nick = entry.actorNickname || 'Anchor';
      const matchedAgent = pack.agents.find(
        (a) => a.nickname.toLowerCase() === nick.toLowerCase()
      );
      const fromId =
        matchedAgent?.id ||
        (nick.toLowerCase().includes('prism')
          ? 'dept-cto-stitch'
          : nick.toLowerCase().includes('mirror')
            ? 'exec-aro'
            : nick.toLowerCase().includes('forge')
              ? 'exec-cto'
              : 'exec-ceo');
      const fromRoleKo =
        matchedAgent?.roleBadge ||
        (fromId === 'dept-cto-stitch'
          ? 'DESIGN'
          : fromId === 'exec-aro'
            ? 'ARO'
            : fromId === 'exec-cto'
              ? 'CTO'
              : 'CEO');
      return {
        id: idx + 1,
        timeLabel: entry.timeLabel,
        fromId,
        fromName: nick,
        fromRoleKo,
        toId: 'all-hands',
        toName: fromId === 'dept-cto-stitch' ? (en ? 'Boardroom' : '대회의실') : (en ? 'Executive Suite' : '임원실'),
        toRoleKo: fromId === 'dept-cto-stitch' ? '대회의실' : '임원실',
        messageKo: entry.reasonKo,
        messageEn: entry.reasonKo,
        channel: 'OPS',
      };
    });
  }, [snapshot?.logs, pack.agents, en]);

  const handleFocusActorFromAinTalk = (actorId: string) => {
    const normalized = actorId.toLowerCase();
    const matchedActor = snapshot?.actors.find(
      (a) => a.id.toLowerCase() === normalized || a.nickname.toLowerCase() === normalized
    );
    if (matchedActor) {
      if (matchedActor.roomId !== activeRoomId) {
        handleSwitchRoom(matchedActor.roomId);
      }
      setSelected(matchedActor);
      ctrlRef.current?.setFollowActor(matchedActor.id);
      if (typeof window !== 'undefined' && window.innerWidth < 960) {
        setRightDrawer('none');
      }
      return;
    }
    if (normalized.includes('stitch') || normalized.includes('prism') || normalized.includes('design')) {
      handleSwitchRoom('boardroom-suite');
      return;
    }
    if (normalized.includes('aro') || normalized.includes('audit') || normalized.includes('mirror')) {
      handlePreset('ARO');
    } else if (normalized.includes('cto') || normalized.includes('forge')) {
      handlePreset('CTO');
    } else {
      handlePreset('CEO');
    }
  };

  const handleAinTalkMessageSent = (_roomId: AinTalkRoomId, text: string) => {
    const preview = text.trim().slice(0, 48);
    if (preview) {
      if (s.headlineLoadingRef) s.headlineLoadingRef.current = false;
      setLatestHeadline(en ? `AIN Talk command · ${preview}` : `AIN Talk 지시 · ${preview}`);
    }
  };

  const handleToggleFollow = (actorId: ExecLiveActorState['id']) => {
    const next = snapshot?.followActorId === actorId ? null : actorId;
    ctrlRef.current?.setFollowActor(next);
  };

  const handleToggleCurtains = () => {
    const next = !curtainsClosed;
    setCurtainsClosed(next);
    ctrlRef.current?.setCurtainsClosed(next);
  };

  const handleCycleLights = () => {
    setLightsMode((prev) => (prev === 'auto' ? 'on' : prev === 'on' ? 'off' : 'auto'));
  };

  const handleSwitchWhiteLabelPack = () => {
    const nextTarget = activePackKey === 'acme' ? PACK_PRESETS[0] : PACK_PRESETS[1];
    void loadPackByKeyOrUrl(nextTarget.key, nextTarget.url);
  };

  // The LIVE badge shows the real clock. `solarHour` only drives the scene lighting.
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const hourDisplay = formatHqClock(nowMs, pack.tenant.cityKey);
  const selectedLive = selected ? snapshot?.actors.find((a) => a.id === selected.id) ?? selected : null;
  const integrationChecks = useMemo(
    () => summarizeIntegrationChecks(integrations),
    [integrations],
  );
  const healthyIntegrations = integrationChecks.ok;
  const waitingWorkItems = useMemo(
    () => formatWaitingWorkItems(integrations, locale),
    [integrations, locale],
  );
  const waitingWorkText = waitingWorkItems.join(' · ');
  const pendingCommandCount = commands.filter((c) => c.status === 'pending').length;

  const boardCopy = BOARD_ACTIVITY_COPY[locale];
  const publicKeyCounts = useMemo(
    () =>
      computePublicKeyCounts({
        activeTasks: s.liveOpsTasks.activeTasks,
        recentEndedTasks: s.liveOpsTasks.recentCompletedTasks,
        loadError: s.liveOpsTasks.loadError,
        locale,
        now: nowMs,
      }),
    [s.liveOpsTasks, locale, nowMs],
  );

  return { isNoir, activePresets, execCount, boardroomCount, handleSwitchRoom, handlePreset, ainTalkApiBasePath, ainTalkSimDialogues, handleFocusActorFromAinTalk, handleAinTalkMessageSent, handleToggleFollow, handleToggleCurtains, handleCycleLights, handleSwitchWhiteLabelPack, hourDisplay, selectedLive, healthyIntegrations, integrationChecks, waitingWorkItems, waitingWorkText, pendingCommandCount, locale, boardCopy, publicKeyCounts, nowMs };
}
