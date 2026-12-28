import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  GitMerge,
  Loader2,
  LogOut,
  Mail,
  MessageSquareShare,
  Trash2,
  Users,
} from 'lucide-react';
import {
  type ClosetInviteMode,
  type ClosetsOverview,
  type RealClosetSummary,
  INVITE_URL_MISSING_CODE,
  InviteOfflineError,
  buildInviteShareMessage,
  copyTextToClipboard,
  createClosetInvitationApi,
  fetchFreshClosetsOverview,
  isUncertainClosetError,
  leaveSharedClosetApi,
  removeClosetMemberApi,
  renameClosetApi,
  revokeClosetInvitationApi,
  shareInviteViaMessage,
} from '../services/closetService.ts';
import { getCurrentDeviceMemberId } from '../services/deviceOwner.ts';
import {
  ApiError,
  isEffectivelyOffline,
  isStaticStandaloneWithoutApi,
} from '../utils/api.ts';
import { localizeApiMessage, tx } from '../utils/i18n.ts';
import { triggerHaptic } from '../utils/nativeBridge.ts';
import { closetAccessGeneration } from '../utils/offlineSync.ts';
import { ResponsiveSheetModal } from './common/AppUI.jsx';

interface SharedClosetModalProps {
  open: boolean;
  onClose: () => void;
  user: { id?: number; displayName?: string; username?: string } | null;
  activeCloset: RealClosetSummary | null;
  lang?: string;
  onOverviewUpdated: (
    overview: ClosetsOverview,
    switchToClosetKey?: string,
    expectedGeneration?: number
  ) => void;
  showToast?: (msg: string) => void;
}

interface SharedClosetModalContentProps {
  onClose: () => void;
  user: { id?: number; displayName?: string; username?: string } | null;
  activeCloset: RealClosetSummary;
  lang: string;
  onOverviewUpdated: (
    overview: ClosetsOverview,
    switchToClosetKey?: string,
    expectedGeneration?: number
  ) => void;
  showToast?: (msg: string) => void;
}

let nextSharedClosetSheetInstance = 0;
const overviewIssuedSeqByMember = new Map<string, number>();
const overviewAppliedSeqByMember = new Map<string, number>();

function SharedClosetModalContent({
  onClose,
  user,
  activeCloset,
  lang,
  onOverviewUpdated,
  showToast,
}: SharedClosetModalContentProps) {
  const [inviteMode, setInviteMode] = useState<ClosetInviteMode>('invite');
  const [deliveryTab, setDeliveryTab] = useState<'email' | 'message'>('email');
  const [inviteeEmail, setInviteeEmail] = useState('');
  const [sharedClosetName, setSharedClosetName] = useState(() =>
    activeCloset.closetType === 'shared'
      ? activeCloset.name
      : tx(lang, '우리 옷장', 'Our Closet')
  );
  const [generatedInviteUrl, setGeneratedInviteUrl] = useState('');
  const [generatedInvitationId, setGeneratedInvitationId] = useState<number | null>(null);
  const [generatedMode, setGeneratedMode] = useState<ClosetInviteMode>('invite');
  const [generatedChannel, setGeneratedChannel] = useState<'email' | 'message' | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [leaveErrorMsg, setLeaveErrorMsg] = useState('');
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState(() => activeCloset.name || '');
  const [confirmLeave, setConfirmLeave] = useState(false);
  const inviteRequestInFlightRef = useRef(false);
  const generatedSeenInPendingRef = useRef(false);
  const mountedRef = useRef(true);
  const sheetInstanceRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    nextSharedClosetSheetInstance += 1;
    sheetInstanceRef.current = nextSharedClosetSheetInstance;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (generatedInvitationId === null) {
      generatedSeenInPendingRef.current = false;
      return;
    }
    const isPending = activeCloset.pendingInvitations.some(
      (inv) => inv.id === generatedInvitationId
    );
    if (isPending) {
      generatedSeenInPendingRef.current = true;
    } else if (generatedSeenInPendingRef.current) {
      generatedSeenInPendingRef.current = false;
      setGeneratedInviteUrl('');
      setGeneratedChannel(null);
      setGeneratedInvitationId(null);
    }
  }, [activeCloset.pendingInvitations, generatedInvitationId]);

  const clearGeneratedIfNotPending = (overview: ClosetsOverview, cancelledId?: number) => {
    const updatedCloset = overview.realClosets.find(
      (c) => c.closetKey === activeCloset.closetKey
    );
    const shownStillPending =
      updatedCloset && generatedInvitationId !== null
        ? updatedCloset.pendingInvitations.some((inv) => inv.id === generatedInvitationId)
        : updatedCloset && cancelledId !== undefined
          ? updatedCloset.pendingInvitations.length > 0
          : true;
    if (
      (cancelledId !== undefined && generatedInvitationId === cancelledId) ||
      !shownStillPending
    ) {
      generatedSeenInPendingRef.current = false;
      setGeneratedInviteUrl('');
      setGeneratedChannel(null);
      setGeneratedInvitationId(null);
    }
  };

  const beginRequest = () => {
    const memberId = getCurrentDeviceMemberId();
    const sheetInstance = sheetInstanceRef.current;
    const expectedGeneration = closetAccessGeneration.get();
    const overviewSeq = (overviewIssuedSeqByMember.get(memberId) ?? 0) + 1;
    overviewIssuedSeqByMember.set(memberId, overviewSeq);
    const isSameMember = () => getCurrentDeviceMemberId() === memberId;
    const isCurrentSheet = () =>
      mountedRef.current && isSameMember() && sheetInstanceRef.current === sheetInstance;
    const applyOverview = (overview: ClosetsOverview, switchToClosetKey?: string) => {
      if (!isSameMember()) return false;
      const appliedSeq = overviewAppliedSeqByMember.get(memberId) ?? 0;
      if (overviewSeq <= appliedSeq) return false;
      overviewAppliedSeqByMember.set(memberId, overviewSeq);
      onOverviewUpdated(
        overview,
        isCurrentSheet() ? switchToClosetKey : undefined,
        expectedGeneration
      );
      return true;
    };
    return { isSameMember, isCurrentSheet, applyOverview };
  };

  const isShared = activeCloset.closetType === 'shared';
  const isOwner = activeCloset.myRole === 'owner';
  const canLeave = isShared && (!activeCloset.isDefaultPersonal || activeCloset.memberCount === 1);
  const leavePlan =
    typeof activeCloset.leave_plan === 'string' && activeCloset.leave_plan.trim()
      ? activeCloset.leave_plan.trim()
      : null;
  const othersItemCount = Math.max(0, Number(activeCloset.othersItemCount || 0));
  const hasLeaveDestinationMeta =
    Object.prototype.hasOwnProperty.call(activeCloset, 'leaveDestinationClosetKey') ||
    Object.prototype.hasOwnProperty.call(activeCloset, 'leaveKeepsCloset');
  const leaveDestKey =
    typeof activeCloset.leaveDestinationClosetKey === 'string' &&
    activeCloset.leaveDestinationClosetKey
      ? activeCloset.leaveDestinationClosetKey
      : null;
  const leaveDestName =
    typeof activeCloset.leaveDestinationClosetName === 'string' &&
    activeCloset.leaveDestinationClosetName
      ? activeCloset.leaveDestinationClosetName
      : null;
  const leaveKeepsCloset = Boolean(activeCloset.leaveKeepsCloset);
  const leaveDestLabel = leaveDestName || leaveDestKey || tx(lang, '내 개인 옷장', 'your personal closet');
  const inviterName = user?.displayName || user?.username || tx(lang, '나', 'Me');

  const formatClosetError = (err: unknown, fallbackKo: string, fallbackEn: string) => {
    if (err instanceof InviteOfflineError) {
      if (err.code === INVITE_URL_MISSING_CODE) {
        return tx(
          lang,
          '초대 링크를 만들지 못했어요. 다시 시도해 주세요.',
          'Could not create invite link. Please try again.'
        );
      }
      return tx(
        lang,
        '인터넷에 연결된 뒤에 다시 시도해 주세요.',
        'Please try again when you are online.'
      );
    }
    return localizeApiMessage((err as Error)?.message, lang) || tx(lang, fallbackKo, fallbackEn);
  };

  const handleSendEmailInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || inviteRequestInFlightRef.current) return;
    setErrorMsg('');
    const cleanEmail = inviteeEmail.trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrorMsg(tx(lang, '올바른 이메일 주소를 입력해 주세요.', 'Enter a valid email address.'));
      return;
    }

    const req = beginRequest();
    inviteRequestInFlightRef.current = true;
    setBusy(true);
    try {
      const res = await createClosetInvitationApi({
        closetKey: activeCloset.closetKey,
        mode: inviteMode,
        channel: 'email',
        inviteeEmail: cleanEmail,
        sharedClosetName: inviteMode === 'merge' ? sharedClosetName.trim() : undefined,
        lang,
      });
      if (!req.isSameMember()) return;
      const resRecord = res && typeof res === 'object' ? (res as unknown as Record<string, unknown>) : null;
      const inviteUrl = typeof res?.inviteUrl === 'string' ? res.inviteUrl.trim() : '';
      if (!resRecord || Boolean(resRecord.offlineQueued) || !inviteUrl) {
        if (req.isCurrentSheet()) {
          setErrorMsg(
            tx(
              lang,
              '초대 링크를 만들지 못했어요. 다시 시도해 주세요.',
              'Could not create invite link. Please try again.'
            )
          );
        }
        return;
      }
      req.applyOverview(res);
      if (!req.isCurrentSheet()) return;
      setGeneratedInviteUrl(inviteUrl);
      const createdId = Number(res?.invitation?.id);
      setGeneratedInvitationId(Number.isInteger(createdId) && createdId > 0 ? createdId : null);
      setGeneratedMode(inviteMode);
      setGeneratedChannel('email');
      setInviteeEmail('');
      triggerHaptic('light');
      showToast?.(
        res.emailSent
          ? tx(lang, '초대 메일을 보냈어요.', 'Invitation email sent.')
          : tx(
              lang,
              '초대 링크를 만들었어요. 아래 링크를 복사해 바로 보내실 수 있어요.',
              'Invite link ready. Copy and share the link below.'
            )
      );
    } catch (err) {
      if (req.isCurrentSheet()) {
        setErrorMsg(
          formatClosetError(err, '초대 메일을 보내지 못했어요.', 'Could not send invitation email.')
        );
      }
    } finally {
      inviteRequestInFlightRef.current = false;
      if (req.isCurrentSheet()) setBusy(false);
    }
  };

  const ensureMessageInviteUrl = async (): Promise<string | null> => {
    if (generatedInviteUrl && generatedMode === inviteMode && generatedChannel === 'message') {
      return generatedInviteUrl;
    }
    if (inviteRequestInFlightRef.current) return null;
    const req = beginRequest();
    inviteRequestInFlightRef.current = true;
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await createClosetInvitationApi({
        closetKey: activeCloset.closetKey,
        mode: inviteMode,
        channel: 'message',
        sharedClosetName: inviteMode === 'merge' ? sharedClosetName.trim() : undefined,
        lang,
      });
      if (!req.isSameMember()) return null;
      const resRecord = res && typeof res === 'object' ? (res as unknown as Record<string, unknown>) : null;
      const inviteUrl = typeof res?.inviteUrl === 'string' ? res.inviteUrl.trim() : '';
      if (!resRecord || Boolean(resRecord.offlineQueued) || !inviteUrl) {
        if (req.isCurrentSheet()) {
          setErrorMsg(
            tx(
              lang,
              '초대 링크를 만들지 못했어요. 다시 시도해 주세요.',
              'Could not create invite link. Please try again.'
            )
          );
        }
        return null;
      }
      req.applyOverview(res);
      if (!req.isCurrentSheet()) return null;
      setGeneratedInviteUrl(inviteUrl);
      const createdId = Number(res?.invitation?.id);
      setGeneratedInvitationId(Number.isInteger(createdId) && createdId > 0 ? createdId : null);
      setGeneratedMode(inviteMode);
      setGeneratedChannel('message');
      return inviteUrl;
    } catch (err) {
      if (req.isCurrentSheet()) {
        setErrorMsg(
          formatClosetError(err, '초대 링크를 만들지 못했어요.', 'Could not create invite link.')
        );
      }
      return null;
    } finally {
      inviteRequestInFlightRef.current = false;
      if (req.isCurrentSheet()) setBusy(false);
    }
  };

  const handleShareViaMessage = async () => {
    if (inviteRequestInFlightRef.current) return;
    const req = beginRequest();
    const url = await ensureMessageInviteUrl();
    if (!url || !req.isCurrentSheet()) return;
    const outcome = await shareInviteViaMessage({
      inviterName,
      closetName:
        inviteMode === 'merge' ? sharedClosetName.trim() || activeCloset.name : activeCloset.name,
      mode: inviteMode,
      inviteUrl: url,
      lang,
    });
    if (!req.isCurrentSheet()) return;
    triggerHaptic('light');
    if (outcome === 'copied') {
      showToast?.(tx(lang, '초대 메시지를 복사했어요. 메신저에 붙여 넣어 보내세요.', 'Invite message copied.'));
    } else if (outcome === 'copy_failed') {
      showToast?.(
        tx(
          lang,
          '메시지 복사에 실패했어요. 아래 주소를 직접 복사해 주세요.',
          'Copy failed. Copy the link shown below.'
        )
      );
    } else {
      showToast?.(tx(lang, '메시지 공유 창을 열었어요.', 'Opened message share sheet.'));
    }
  };

  const handleCopyInviteLink = async () => {
    const req = beginRequest();
    const url = await ensureMessageInviteUrl();
    if (!url || !req.isCurrentSheet()) return;
    const copied = await copyTextToClipboard(url);
    if (!req.isCurrentSheet()) return;
    triggerHaptic('selection');
    showToast?.(
      copied
        ? tx(lang, '초대 링크를 복사했어요.', 'Invite link copied.')
        : tx(lang, '링크 복사에 실패했어요. 아래 주소를 직접 복사해 주세요.', 'Copy failed. Copy the link shown below.')
    );
  };

  const handleRevokeInvite = async (invitationId: number) => {
    if (busy) return;
    const req = beginRequest();
    setBusy(true);
    try {
      const overview = await revokeClosetInvitationApi(invitationId);
      if (!req.isSameMember()) return;
      req.applyOverview(overview);
      if (!req.isCurrentSheet()) return;
      clearGeneratedIfNotPending(overview, invitationId);
      showToast?.(tx(lang, '대기 중인 초대를 취소했어요.', 'Pending invitation cancelled.'));
    } catch (err) {
      if (req.isCurrentSheet()) {
        setErrorMsg(
          formatClosetError(err, '초대를 취소하지 못했어요.', 'Failed to cancel invitation.')
        );
      }
    } finally {
      if (req.isCurrentSheet()) setBusy(false);
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !renameValue.trim()) return;
    const req = beginRequest();
    setBusy(true);
    try {
      const overview = await renameClosetApi(activeCloset.closetKey, renameValue.trim());
      if (!req.isSameMember()) return;
      req.applyOverview(overview);
      if (!req.isCurrentSheet()) return;
      clearGeneratedIfNotPending(overview);
      setRenameOpen(false);
      showToast?.(tx(lang, '옷장 이름을 바꿨어요.', 'Closet renamed.'));
    } catch (err) {
      if (req.isCurrentSheet()) {
        setErrorMsg(
          formatClosetError(err, '옷장 이름을 바꾸지 못했어요.', 'Could not rename this closet.')
        );
      }
    } finally {
      if (req.isCurrentSheet()) setBusy(false);
    }
  };

  const handleLeaveShared = async () => {
    if (busy) return;
    const req = beginRequest();
    const wasOfflineBeforeSend = isEffectivelyOffline() || isStaticStandaloneWithoutApi();
    const unconfirmedMsg = tx(
      lang,
      '처리됐는지 확인하지 못했어요. 새로고침해서 확인해 주세요.',
      "We couldn't confirm it. Please refresh to check."
    );
    const buildLeaveToast = (
      overview: ClosetsOverview,
      counts: {
        reclaimedCount?: number;
        movedOthersCount?: number;
        keptAsPersonal?: boolean;
        destinationClosetKey?: string | null;
      }
    ) => {
      const reclaimedCount = Math.max(0, Number(counts.reclaimedCount || 0));
      const movedOthersCount = Math.max(0, Number(counts.movedOthersCount || 0));
      const destClosetName = counts.destinationClosetKey
        ? overview.realClosets.find((c) => c.closetKey === counts.destinationClosetKey)?.name || ''
        : '';
      return counts.keptAsPersonal
        ? tx(
            lang,
            '옮길 다른 개인 옷장이 없어 이 옷장을 내 개인 옷장으로 바꿨어요. 옷과 내가 적은 기록은 남고, 다른 사람이 적은 관리 메모와 비용은 지웠어요. 대기 중인 초대는 모두 취소했어요.',
            'No other personal closet was available, so this closet became your personal closet. Clothes and the records you wrote stayed, care notes and costs others wrote were erased, and pending invitations were cancelled.'
          )
        : reclaimedCount > 0 && movedOthersCount > 0
          ? destClosetName
            ? tx(
                lang,
                `공유 옷장에서 나갔어요. 내 옷 ${reclaimedCount}벌과 다른 사람이 두고 간 옷 ${movedOthersCount}벌을 "${destClosetName}" 옷장으로 옮겼어요.`,
                `Left shared closet. Moved ${reclaimedCount} of your items and ${movedOthersCount} left by others to "${destClosetName}".`
              )
            : tx(
                lang,
                `공유 옷장에서 나갔어요. 내 옷 ${reclaimedCount}벌과 다른 사람이 두고 간 옷 ${movedOthersCount}벌을 내 옷장으로 옮겼어요.`,
                `Left shared closet. Moved ${reclaimedCount} of your items and ${movedOthersCount} left by others to your closet.`
              )
          : movedOthersCount > 0
            ? destClosetName
              ? tx(
                  lang,
                  `공유 옷장에서 나갔어요. 다른 사람이 두고 간 옷 ${movedOthersCount}벌을 "${destClosetName}" 옷장으로 옮겼어요.`,
                  `Left shared closet. Moved ${movedOthersCount} item${movedOthersCount === 1 ? '' : 's'} left by others to "${destClosetName}".`
                )
              : tx(
                  lang,
                  `공유 옷장에서 나갔어요. 다른 사람이 두고 간 옷 ${movedOthersCount}벌을 내 옷장으로 옮겼어요.`,
                  `Left shared closet. Moved ${movedOthersCount} item${movedOthersCount === 1 ? '' : 's'} left by others to your closet.`
                )
            : reclaimedCount > 0
              ? destClosetName
                ? tx(
                    lang,
                    `공유 옷장에서 나갔어요. 내 옷 ${reclaimedCount}벌을 "${destClosetName}" 옷장으로 옮겼어요.`,
                    `Left shared closet and moved ${reclaimedCount} items to "${destClosetName}".`
                  )
                : tx(
                    lang,
                    `공유 옷장에서 나갔어요. 내 옷 ${reclaimedCount}벌을 내 옷장으로 옮겼어요.`,
                    `Left shared closet and moved ${reclaimedCount} items back to your closet.`
                  )
              : tx(lang, '공유 옷장에서 나갔어요.', 'Left shared closet.');
    };
    const pickNextPersonal = (overview: ClosetsOverview, destinationClosetKey?: string | null) =>
      (destinationClosetKey &&
        overview.realClosets.find((c) => c.closetKey === destinationClosetKey)?.closetKey) ||
      overview.realClosets.find((c) => c.isDefaultPersonal)?.closetKey;

    setLeaveErrorMsg('');
    setBusy(true);
    try {
      const rawRes = await leaveSharedClosetApi(activeCloset.closetKey, true, leavePlan);
      if (!req.isSameMember()) return;
      if (!('realClosets' in rawRes) || !Array.isArray(rawRes.realClosets)) {
        let refreshedOverview: ClosetsOverview | null = null;
        try {
          refreshedOverview = await fetchFreshClosetsOverview();
        } catch {
          refreshedOverview = null;
        }
        if (!req.isSameMember()) return;
        if (refreshedOverview) {
          const nextPersonal = pickNextPersonal(refreshedOverview, rawRes.destinationClosetKey);
          req.applyOverview(refreshedOverview, nextPersonal);
          if (!req.isCurrentSheet()) return;
          showToast?.(buildLeaveToast(refreshedOverview, rawRes));
          onClose();
          return;
        }
        if (!req.isCurrentSheet()) return;
        showToast?.(
          tx(
            lang,
            '공유 옷장에서 나갔어요. 옷장 목록을 새로고침해 주세요.',
            'Left the shared closet. Please refresh your closet list.'
          )
        );
        onClose();
        return;
      }
      const res = rawRes;
      const nextPersonal = pickNextPersonal(res, res.destinationClosetKey);
      req.applyOverview(res, nextPersonal);
      if (!req.isCurrentSheet()) return;
      showToast?.(buildLeaveToast(res, res));
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.data?.code === 'LEAVE_PLAN_CHANGED') {
        let freshOverview: ClosetsOverview | null = null;
        try {
          freshOverview = await fetchFreshClosetsOverview();
        } catch {
          freshOverview = null;
        }
        if (!req.isSameMember()) return;
        if (freshOverview) {
          req.applyOverview(freshOverview);
        }
        if (!req.isCurrentSheet()) return;
        if (freshOverview) {
          clearGeneratedIfNotPending(freshOverview);
        }
        setConfirmLeave(true);
        setLeaveErrorMsg(
          tx(
            lang,
            '그사이 옷장이 바뀌었어요. 바뀐 내용을 다시 확인해 주세요.',
            'The closet changed in the meantime. Please check again.'
          )
        );
        return;
      }
      if (!wasOfflineBeforeSend && isUncertainClosetError(err)) {
        let freshOverview: ClosetsOverview | null = null;
        try {
          freshOverview = await fetchFreshClosetsOverview();
        } catch {
          if (req.isCurrentSheet()) {
            setLeaveErrorMsg(unconfirmedMsg);
          }
          return;
        }
        if (!req.isSameMember()) return;
        const updatedCloset = freshOverview.realClosets.find(
          (c) => c.closetKey === activeCloset.closetKey
        );
        const keptAsPersonalNow = Boolean(
          updatedCloset &&
            leaveKeepsCloset &&
            updatedCloset.closetType === 'personal' &&
            updatedCloset.memberCount === 1
        );
        const didLeave =
          !updatedCloset || keptAsPersonalNow || !updatedCloset.members.some((m) => m.isMe);
        if (didLeave) {
          const nextPersonal = pickNextPersonal(
            freshOverview,
            keptAsPersonalNow ? activeCloset.closetKey : leaveDestKey
          );
          req.applyOverview(freshOverview, nextPersonal);
          if (!req.isCurrentSheet()) return;
          showToast?.(
            buildLeaveToast(freshOverview, {
              keptAsPersonal: keptAsPersonalNow,
              destinationClosetKey: keptAsPersonalNow ? activeCloset.closetKey : leaveDestKey,
            })
          );
          onClose();
          return;
        }
      }
      if (req.isCurrentSheet()) {
        setLeaveErrorMsg(
          formatClosetError(
            err,
            '공유 옷장에서 나가지 못했어요.',
            'Could not leave this shared closet.'
          )
        );
      }
    } finally {
      if (req.isCurrentSheet()) setBusy(false);
    }
  };

  const handleRemoveMember = async (memberUserId: number, memberName: string) => {
    if (busy) return;
    const req = beginRequest();
    const wasOfflineBeforeSend = isEffectivelyOffline() || isStaticStandaloneWithoutApi();
    setErrorMsg('');
    setBusy(true);
    try {
      const res = await removeClosetMemberApi(activeCloset.closetKey, memberUserId);
      if (!req.isSameMember()) return;
      req.applyOverview(res);
      if (!req.isCurrentSheet()) return;
      clearGeneratedIfNotPending(res);
      showToast?.(
        tx(lang, `${memberName}님과의 공유를 해제했어요.`, `Removed ${memberName} from this closet.`)
      );
    } catch (err) {
      if (!wasOfflineBeforeSend && isUncertainClosetError(err)) {
        let freshOverview: ClosetsOverview | null = null;
        try {
          freshOverview = await fetchFreshClosetsOverview();
        } catch {
          if (req.isCurrentSheet()) {
            setErrorMsg(
              tx(
                lang,
                '처리됐는지 확인하지 못했어요. 새로고침해서 확인해 주세요.',
                "We couldn't confirm it. Please refresh to check."
              )
            );
          }
          return;
        }
        if (!req.isSameMember()) return;
        const updatedCloset = freshOverview.realClosets.find(
          (c) => c.closetKey === activeCloset.closetKey
        );
        const wasRemoved = Boolean(
          updatedCloset && !updatedCloset.members.some((m) => m.userId === memberUserId)
        );
        if (wasRemoved) {
          req.applyOverview(freshOverview);
          if (!req.isCurrentSheet()) return;
          clearGeneratedIfNotPending(freshOverview);
          showToast?.(
            tx(
              lang,
              `${memberName}님과의 공유를 해제했어요.`,
              `Removed ${memberName} from this closet.`
            )
          );
          return;
        }
      }
      if (req.isCurrentSheet()) {
        setErrorMsg(
          formatClosetError(err, '멤버를 내보내지 못했어요.', 'Could not remove this member.')
        );
      }
    } finally {
      if (req.isCurrentSheet()) setBusy(false);
    }
  };

  const previewMsg = buildInviteShareMessage({
    inviterName,
    closetName:
      inviteMode === 'merge' ? sharedClosetName.trim() || activeCloset.name : activeCloset.name,
    mode: inviteMode,
    inviteUrl:
      generatedChannel === 'message' && generatedInviteUrl
        ? generatedInviteUrl
        : 'https://ainvtry.com/app/invite/...',
    lang,
  });

  return (
    <div className="sc-sheet-stack">
        {/* Current Members & Rename */}
        <div className="sc-card-box">
          <div className="sc-member-row">
            <span className="sc-section-label">
              {tx(
                lang,
                `함께 쓰는 멤버 (${activeCloset.memberCount}명)`,
                `Members (${activeCloset.memberCount})`
              )}
            </span>
            <button
              type="button"
              className="text-xs underline opacity-75 cursor-pointer bg-transparent border-0 text-inherit"
              onClick={() =>
                setRenameOpen((prev) => {
                  if (!prev) setRenameValue(activeCloset.name || '');
                  return !prev;
                })
              }
            >
              {tx(lang, '이름 변경', 'Rename')}
            </button>
          </div>

          {renameOpen && (
            <form onSubmit={handleRenameSubmit} className="flex gap-2">
              <input
                type="text"
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                maxLength={60}
                placeholder={tx(lang, '새 옷장 이름', 'New closet name')}
                aria-label={tx(lang, '새 옷장 이름', 'New closet name')}
                className="sc-input"
              />
              <button
                type="submit"
                disabled={busy || !renameValue.trim()}
                className="sc-primary-pill"
                style={{ width: 'auto', flexShrink: 0 }}
              >
                {tx(lang, '저장', 'Save')}
              </button>
            </form>
          )}

          {activeCloset.members.map((member) => {
            const initial = (member.displayName || member.username || '?').slice(0, 1).toUpperCase();
            return (
              <div key={member.userId} className="sc-member-row">
                <div className="sc-member-info">
                  <span className="sc-member-avatar" aria-hidden="true">
                    {initial}
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">
                      {member.displayName}
                      {member.isMe ? tx(lang, ' (나)', ' (You)') : ''}
                    </div>
                    <div className="text-xs opacity-65">
                      {member.role === 'owner'
                        ? tx(lang, '관리자 · 공동 편집', 'Owner · Can edit')
                        : tx(lang, '멤버 · 공동 편집', 'Member · Can edit')}
                    </div>
                  </div>
                </div>
                {isShared && isOwner && !member.isMe && (
                  <button
                    type="button"
                    disabled={busy}
                    className="text-xs underline opacity-70 cursor-pointer bg-transparent border-0 text-inherit"
                    onClick={() => void handleRemoveMember(member.userId, member.displayName)}
                  >
                    {tx(lang, '내보내기', 'Remove')}
                  </button>
                )}
              </div>
            );
          })}

          <div className="text-xs opacity-65 pt-1">
            {tx(
              lang,
              '착용 캘린더, 체형과 피부톤 프로필, 사고 싶은 옷은 각자 따로 보관돼요.',
              'Your wear calendar, body profile, and wishlist always stay private to you.'
            )}
          </div>
        </div>

        {/* Connection Mode Selector (Invite vs Merge) */}
        <div className="flex flex-col gap-2">
          <span className="sc-section-label">{tx(lang, '초대 방식 선택', 'Choose how to connect')}</span>

          <button
            type="button"
            className={`sc-mode-card ${inviteMode === 'invite' ? 'is-selected' : ''}`}
            data-invite-mode="invite"
            aria-pressed={inviteMode === 'invite'}
            onClick={() => {
              triggerHaptic('selection');
              setInviteMode('invite');
              setGeneratedInviteUrl('');
              setGeneratedChannel(null);
              setGeneratedInvitationId(null);
            }}
          >
            <div className="sc-mode-card-head">
              <span className="inline-flex items-center gap-2">
                <Users size={15} aria-hidden="true" />
                <span>{tx(lang, '내 옷장에 초대하기', 'Invite to this closet')}</span>
              </span>
              {inviteMode === 'invite' && <Check size={15} aria-hidden="true" />}
            </div>
            <span className="sc-mode-card-desc">
              {tx(
                lang,
                '상대방이 지금 보고 있는 옷장을 함께 보고 정리할 수 있어요.',
                'Let your partner view, add, and manage clothes in this closet together.'
              )}
            </span>
          </button>

          <button
            type="button"
            className={`sc-mode-card ${inviteMode === 'merge' ? 'is-selected' : ''}`}
            data-invite-mode="merge"
            aria-pressed={inviteMode === 'merge'}
            onClick={() => {
              triggerHaptic('selection');
              setInviteMode('merge');
              setGeneratedInviteUrl('');
              setGeneratedChannel(null);
              setGeneratedInvitationId(null);
            }}
          >
            <div className="sc-mode-card-head">
              <span className="inline-flex items-center gap-2">
                <GitMerge size={15} aria-hidden="true" />
                <span>{tx(lang, '서로의 옷장 합치기', 'Merge two closets')}</span>
              </span>
              {inviteMode === 'merge' && <Check size={15} aria-hidden="true" />}
            </div>
            <span className="sc-mode-card-desc">
              {tx(
                lang,
                '두 사람의 옷을 하나의 공유 옷장으로 모아요. 옷마다 원래 주인이 표시돼요.',
                'Combine both wardrobes into one shared closet while keeping each item’s owner tag.'
              )}
            </span>
          </button>

          {inviteMode === 'merge' && !isShared && (
            <div className="pt-1">
              <label className="sc-section-label block mb-1.5" htmlFor="shared-closet-name-input">
                {tx(lang, '합쳐질 공유 옷장 이름', 'Shared closet name')}
              </label>
              <input
                id="shared-closet-name-input"
                type="text"
                value={sharedClosetName}
                onChange={(e) => setSharedClosetName(e.target.value)}
                maxLength={60}
                placeholder={tx(lang, '예: 우리 옷장', 'e.g. Our Closet')}
                className="sc-input"
              />
            </div>
          )}
        </div>

        {/* Delivery Channels: Email | Message */}
        <div className="flex flex-col gap-3">
          <div className="sc-mode-segment" role="tablist" aria-label={tx(lang, '초대 전달 방식', 'Delivery method')}>
            <button
              type="button"
              role="tab"
              aria-selected={deliveryTab === 'email'}
              className={`sc-mode-segment-btn ${deliveryTab === 'email' ? 'is-active' : ''}`}
              onClick={() => {
                triggerHaptic('selection');
                setDeliveryTab('email');
              }}
            >
              <Mail size={14} aria-hidden="true" />
              <span>{tx(lang, '이메일로 보내기', 'Send by email')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={deliveryTab === 'message'}
              className={`sc-mode-segment-btn ${deliveryTab === 'message' ? 'is-active' : ''}`}
              onClick={() => {
                triggerHaptic('selection');
                setDeliveryTab('message');
              }}
            >
              <MessageSquareShare size={14} aria-hidden="true" />
              <span>{tx(lang, '메시지로 공유하기', 'Share via message')}</span>
            </button>
          </div>

          {deliveryTab === 'email' ? (
            <form onSubmit={handleSendEmailInvite} className="flex flex-col gap-2.5">
              <input
                type="email"
                value={inviteeEmail}
                onChange={(e) => setInviteeEmail(e.target.value)}
                placeholder={tx(lang, '받는 사람 이메일 주소', 'Recipient email address')}
                aria-label={tx(lang, '받는 사람 이메일 주소', 'Recipient email address')}
                className="sc-input"
                required
              />
              <button type="submit" disabled={busy} className="sc-primary-pill">
                {busy ? <Loader2 size={16} className="animate-spin" /> : <Mail size={15} />}
                <span>{tx(lang, '초대 메일 보내기', 'Send invitation email')}</span>
              </button>
            </form>
          ) : (
            <div className="flex flex-col gap-2.5">
              <div className="sc-inline-link-box">{previewMsg}</div>
              <div className="sc-btn-row-2">
                <button
                  type="button"
                  disabled={busy}
                  className="sc-primary-pill"
                  onClick={() => void handleShareViaMessage()}
                >
                  {busy ? <Loader2 size={15} className="animate-spin" /> : <MessageSquareShare size={15} />}
                  <span>{tx(lang, '메시지로 공유', 'Share message')}</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  className="sc-secondary-pill"
                  onClick={() => void handleCopyInviteLink()}
                >
                  <Copy size={15} />
                  <span>{tx(lang, '초대 링크 복사', 'Copy link')}</span>
                </button>
              </div>
            </div>
          )}

          {generatedInviteUrl && (
            <div className="sc-card-box">
              <span className="sc-section-label">
                {tx(lang, '발급된 초대 링크 (7일간 유효)', 'Active invite link (valid for 7 days)')}
              </span>
              <div className="sc-inline-link-box">{generatedInviteUrl}</div>
              {generatedChannel === 'email' && (
                <p className="text-xs opacity-70 m-0">
                  {tx(
                    lang,
                    '초대한 이메일 주소로만 사용할 수 있어요.',
                    'This link only works for the invited email address.'
                  )}
                </p>
              )}
              <button
                type="button"
                className="sc-secondary-pill"
                onClick={async () => {
                  const req = beginRequest();
                  const copied = await copyTextToClipboard(generatedInviteUrl);
                  if (!req.isCurrentSheet()) return;
                  showToast?.(
                    copied
                      ? tx(lang, '초대 링크를 복사했어요.', 'Invite link copied.')
                      : tx(
                          lang,
                          '링크 복사에 실패했어요. 아래 주소를 직접 복사해 주세요.',
                          'Copy failed. Copy the link shown below.'
                        )
                  );
                }}
              >
                <Copy size={14} />
                <span>{tx(lang, '링크 복사', 'Copy link')}</span>
              </button>
            </div>
          )}

          {errorMsg && (
            <p className="text-xs text-red-500 font-medium" role="alert">
              {errorMsg}
            </p>
          )}
        </div>

        {/* Pending Invitations */}
        {activeCloset.pendingInvitations.length > 0 && (
          <div className="sc-card-box">
            <span className="sc-section-label">
              {tx(
                lang,
                `대기 중인 초대 (${activeCloset.pendingInvitations.length}건)`,
                `Pending invitations (${activeCloset.pendingInvitations.length})`
              )}
            </span>
            {activeCloset.pendingInvitations.map((inv) => (
              <div key={inv.id} className="sc-member-row text-xs">
                <div className="min-w-0">
                  <div className="font-semibold truncate">
                    {inv.inviteeHidden
                      ? tx(lang, '초대 대기 중', 'Invitation pending')
                      : inv.inviteeEmail ||
                        (inv.mode === 'merge'
                          ? tx(lang, '옷장 합치기 링크', 'Merge invite link')
                          : tx(lang, '공유 초대 링크', 'Share invite link'))}
                  </div>
                  <div className="opacity-65">
                    {inv.mode === 'merge'
                      ? tx(lang, '서로의 옷장 합치기', 'Merge closets')
                      : tx(lang, '내 옷장에 초대', 'Invite to closet')}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  className="inline-flex items-center gap-1 text-xs underline opacity-75 cursor-pointer bg-transparent border-0 text-inherit"
                  onClick={() => void handleRevokeInvite(inv.id)}
                >
                  <Trash2 size={13} aria-hidden="true" />
                  <span>{tx(lang, '취소', 'Revoke')}</span>
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Leave Shared Closet */}
        {canLeave && (
          <div className="pt-2 border-t border-black/10 dark:border-white/10">
            {!confirmLeave ? (
              <button
                type="button"
                className="sc-secondary-pill"
                onClick={() => setConfirmLeave(true)}
              >
                <LogOut size={15} aria-hidden="true" />
                <span>{tx(lang, '이 공유 옷장 나가기', 'Leave this shared closet')}</span>
              </button>
            ) : (
              <div className="sc-card-box">
                {leaveKeepsCloset ? (
                  <>
                    <p className="text-xs leading-relaxed" data-leave-kept-notice="true">
                      {tx(
                        lang,
                        '옮길 다른 개인 옷장이 없어 이 옷장을 내 개인 옷장으로 바꿔 그대로 둬요. 옷과 내가 적은 기록은 남고, 다른 사람이 적은 관리 메모와 비용은 지워져요. 대기 중인 초대는 모두 취소돼요.',
                        'You have no other personal closet to move items to, so this closet will become your personal closet. Clothes and the records you wrote stay, and care notes and costs others wrote are erased. Pending invitations will be cancelled.'
                      )}
                    </p>
                    {activeCloset.memberCount === 1 && othersItemCount > 0 && (
                      <p className="text-xs leading-relaxed" data-leave-others-notice="true">
                        {tx(
                          lang,
                          `다른 사람이 두고 간 옷 ${othersItemCount}벌도 이 옷장에 남아요. 다른 사람이 두고 간 옷은 내 옷이 되고, 그 옷에 다른 사람이 적은 관리 메모와 비용은 지워져요.`,
                          `${othersItemCount} item${othersItemCount === 1 ? '' : 's'} left by others will stay in this closet too. Clothes left by others become yours, and the care notes and costs others wrote on them are erased.`
                        )}
                      </p>
                    )}
                  </>
                ) : hasLeaveDestinationMeta && !leaveDestKey ? (
                  <>
                    <p className="text-xs leading-relaxed" data-leave-stay-notice="true">
                      {tx(
                        lang,
                        '옮길 개인 옷장이 없어 내가 올린 옷도 이 공유 옷장에 남아요.',
                        'You have no private personal closet to move items to, so items you added will stay in this shared closet.'
                      )}
                    </p>
                    {activeCloset.memberCount > 1 && (
                      <p className="text-xs leading-relaxed" data-leave-notes-erased-notice="true">
                        {tx(
                          lang,
                          '공유 옷장에 남는 옷에 내가 적은 관리 메모와 비용은 지워져요.',
                          'Care notes and costs you wrote on clothes that stay will be erased.'
                        )}
                      </p>
                    )}
                  </>
                ) : leaveDestKey ? (
                  <>
                    <p className="text-xs leading-relaxed">
                      {tx(
                        lang,
                        `공유 옷장에서 나가면 내가 원래 등록한 옷은 "${leaveDestLabel}"(내 개인 옷장)으로 옮겨져요.`,
                        `Leaving moves items owned by you to "${leaveDestLabel}" (your personal closet).`
                      )}
                    </p>
                    <p className="text-xs leading-relaxed" data-leave-my-clothes-notes-notice="true">
                      {tx(
                        lang,
                        '내 옷에 다른 사람이 적은 관리 메모와 비용은 옮기지 않고 지워져요.',
                        'Care notes and costs others wrote on your clothes are not moved and are erased.'
                      )}
                    </p>
                    {activeCloset.memberCount > 1 && (
                      <>
                        <p className="text-xs leading-relaxed" data-leave-shared-scope-notice="true">
                          {tx(
                            lang,
                            "'함께 입는 옷'으로 표시한 옷은 공유 옷장에 남아요.",
                            'Items marked "Shared" stay in the shared closet.'
                          )}
                        </p>
                        <p className="text-xs leading-relaxed" data-leave-notes-erased-notice="true">
                          {tx(
                            lang,
                            '공유 옷장에 남는 옷에 내가 적은 관리 메모와 비용은 지워져요.',
                            'Care notes and costs you wrote on clothes that stay will be erased.'
                          )}
                        </p>
                      </>
                    )}
                    {activeCloset.memberCount === 1 && othersItemCount > 0 && (
                      <p className="text-xs leading-relaxed" data-leave-others-notice="true">
                        {tx(
                          lang,
                          `다른 사람이 두고 간 옷 ${othersItemCount}벌도 "${leaveDestLabel}" 옷장으로 옮겨요. 다른 사람이 두고 간 옷은 내 옷이 되고, 그 옷에 다른 사람이 적은 관리 메모와 비용은 지워져요.`,
                          `${othersItemCount} item${othersItemCount === 1 ? '' : 's'} left by others will move to "${leaveDestLabel}" too. Clothes left by others become yours, and the care notes and costs others wrote on them are erased.`
                        )}
                      </p>
                    )}
                    {activeCloset.memberCount === 1 && (
                      <p className="text-xs leading-relaxed" data-leave-records-notice="true">
                        {tx(
                          lang,
                          `남은 저장된 코디와 착용 기록도 "${leaveDestLabel}" 옷장으로 옮겨져요.`,
                          `Remaining saved outfits and wear records will move to "${leaveDestLabel}" too.`
                        )}
                      </p>
                    )}
                  </>
                ) : (
                  <>
                    <p className="text-xs leading-relaxed">
                      {tx(
                        lang,
                        '공유 옷장에서 나가면 내가 원래 등록한 옷은 내 개인 옷장으로 안전하게 되돌아와요.',
                        'Leaving returns items owned by you back to your personal closet.'
                      )}
                    </p>
                    <p className="text-xs leading-relaxed" data-leave-my-clothes-notes-notice="true">
                      {tx(
                        lang,
                        '내 옷에 다른 사람이 적은 관리 메모와 비용은 옮기지 않고 지워져요.',
                        'Care notes and costs others wrote on your clothes are not moved and are erased.'
                      )}
                    </p>
                    {activeCloset.memberCount > 1 && (
                      <>
                        <p className="text-xs leading-relaxed" data-leave-shared-scope-notice="true">
                          {tx(
                            lang,
                            "'함께 입는 옷'으로 표시한 옷은 공유 옷장에 남아요.",
                            'Items marked "Shared" stay in the shared closet.'
                          )}
                        </p>
                        <p className="text-xs leading-relaxed" data-leave-notes-erased-notice="true">
                          {tx(
                            lang,
                            '공유 옷장에 남는 옷에 내가 적은 관리 메모와 비용은 지워져요.',
                            'Care notes and costs you wrote on clothes that stay will be erased.'
                          )}
                        </p>
                      </>
                    )}
                    {activeCloset.memberCount === 1 && othersItemCount > 0 && (
                      <p className="text-xs leading-relaxed" data-leave-others-notice="true">
                        {tx(
                          lang,
                          `다른 사람이 두고 간 옷 ${othersItemCount}벌도 내 옷장으로 옮겨요. 다른 사람이 두고 간 옷은 내 옷이 되고, 그 옷에 다른 사람이 적은 관리 메모와 비용은 지워져요.`,
                          `${othersItemCount} item${othersItemCount === 1 ? '' : 's'} left by others will move to your closet too. Clothes left by others become yours, and the care notes and costs others wrote on them are erased.`
                        )}
                      </p>
                    )}
                    {activeCloset.memberCount === 1 && (
                      <p className="text-xs leading-relaxed" data-leave-records-notice="true">
                        {tx(
                          lang,
                          '남은 저장된 코디와 착용 기록도 내 개인 옷장으로 옮겨져요.',
                          'Remaining saved outfits and wear records will move to your personal closet too.'
                        )}
                      </p>
                    )}
                  </>
                )}
                {leaveErrorMsg && (
                  <p className="text-xs text-red-500 font-medium" role="alert">
                    {leaveErrorMsg}
                  </p>
                )}
                <div className="sc-btn-row-2">
                  <button
                    type="button"
                    className="sc-secondary-pill"
                    onClick={() => {
                      setLeaveErrorMsg('');
                      setConfirmLeave(false);
                    }}
                  >
                    {tx(lang, '취소', 'Cancel')}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    className="sc-primary-pill"
                    onClick={() => void handleLeaveShared()}
                  >
                    {tx(lang, '나가기 확인', 'Confirm leave')}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
  );
}

/**
 * Variant A Shared Closet Invite & Merge Management Sheet
 * Supports:
 *  - Mode 1: Invite partner into current closet (`invite`)
 *  - Mode 2: Merge two users' real closets into a shared closet (`merge`)
 *  - Delivery via Email (Resend / preview) or Message/Link (Web Share API, SMS, Copy)
 *  - Member roster, pending invite revocation, rename, and leave with item reclamation
 */
export default function SharedClosetModal({
  open,
  onClose,
  user,
  activeCloset,
  lang = 'ko',
  onOverviewUpdated,
  showToast,
}: SharedClosetModalProps) {
  if (!activeCloset) return null;

  return (
    <ResponsiveSheetModal
      id="shared-closet-modal"
      open={open}
      onClose={onClose}
      lang={lang}
      eyebrow={activeCloset.name}
      title={tx(lang, '옷장 함께 쓰기', 'Share Closet')}
      maxWidth={500}
      actions={null}
      footer={null}
      expandable={false}
      onExpandedChange={undefined}
    >
      {open ? (
        <SharedClosetModalContent
          key={`${getCurrentDeviceMemberId()}:${user?.id ?? ''}:${activeCloset.closetKey}:${lang}`}
          onClose={onClose}
          user={user}
          activeCloset={activeCloset}
          lang={lang}
          onOverviewUpdated={onOverviewUpdated}
          showToast={showToast}
        />
      ) : null}
    </ResponsiveSheetModal>
  );
}
