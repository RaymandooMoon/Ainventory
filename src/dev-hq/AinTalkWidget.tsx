import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { DevHqLocale, DevHqSkinMode, SimDialogueEntry } from './devHqTypes';
import { getPortraitUrl } from './officeStageAssets';

export type AinTalkRoomId =
  | 'all-hands'
  | 'product'
  | 'design'
  | 'finance'
  | 'audit'
  | 'ceo-dm';

export interface AinTalkServerMessage {
  id: number;
  roomId: AinTalkRoomId;
  senderId: string;
  senderName: string;
  senderRoleKo: string;
  senderKind: 'chairman' | 'employee' | 'system';
  recipientId: string | null;
  bodyKo: string;
  bodyEn: string;
  isPrivate: boolean;
  attachmentUrl?: string | null;
  attachmentName?: string | null;
  attachmentMime?: string | null;
  createdAtMs: number;
  createdAt?: string;
}

interface AinTalkRoomMeta {
  id: AinTalkRoomId;
  badge: string;
  titleKo: string;
  titleEn: string;
  membersCount: number;
  isPrivate: boolean;
  seedKo: string;
  seedEn: string;
  seedSender: string;
  seedSenderId: string;
  seedRoleKo: string;
}

const AIN_TALK_ROOMS: ReadonlyArray<AinTalkRoomMeta> = [
  {
    id: 'all-hands',
    badge: '전사',
    titleKo: '전사 라운지',
    titleEn: 'All-Hands Lounge',
    membersCount: 16,
    isPrivate: false,
    seedKo: '안녕하세요, 전 임직원 16명 접속 중입니다. 새 업무나 배포가 시작되면 이곳에 바로 공유됩니다.',
    seedEn: 'All 16 staff are online. Live deploys, reviews, and cross-team syncs appear here.',
    seedSender: 'Anchor',
    seedSenderId: 'exec-ceo',
    seedRoleKo: 'CEO',
  },
  {
    id: 'product',
    badge: '개발',
    titleKo: '프로덕트 · 개발',
    titleEn: 'Product & Eng',
    membersCount: 6,
    isPrivate: false,
    seedKo: '3D 피팅 스튜디오, API, CI/CD 배포 현황을 실시간으로 조율하는 방입니다.',
    seedEn: 'Live sync room for 3D fitting studio, backend APIs, and CI/CD.',
    seedSender: 'Forge',
    seedSenderId: 'exec-cto',
    seedRoleKo: 'CTO',
  },
  {
    id: 'design',
    badge: '시안',
    titleKo: '디자인 스튜디오',
    titleEn: 'Design Studio',
    membersCount: 3,
    isPrivate: false,
    seedKo: 'Stitch 시안, Apple HIG 무채색 레이아웃, 카피 교정 내용을 공유합니다.',
    seedEn: 'Sharing Stitch mockups, Apple HIG layouts, and copy polish.',
    seedSender: 'Prism',
    seedSenderId: 'dept-cto-stitch',
    seedRoleKo: '디자인',
  },
  {
    id: 'finance',
    badge: '재무',
    titleKo: '경영 · 재무',
    titleEn: 'Finance & Growth',
    membersCount: 5,
    isPrivate: true,
    seedKo: 'USCPA 65% 공헌이익 방어선과 구독 수익 지표를 관리하는 비공개 방입니다.',
    seedEn: 'Private room for USCPA 65% gross margin guard and subscription metrics.',
    seedSender: 'Ledger',
    seedSenderId: 'dept-ceo-finance',
    seedRoleKo: '재무',
  },
  {
    id: 'audit',
    badge: '감찰',
    titleKo: '인사 · 감찰',
    titleEn: 'ARO Audit',
    membersCount: 4,
    isPrivate: true,
    seedKo: '전 임직원 품질 감사, 칭찬(Kudos), 프라이버시 준수 여부를 점검합니다.',
    seedEn: 'Private room for ARO audits, Kudos awards, and privacy compliance.',
    seedSender: 'Mirror',
    seedSenderId: 'exec-aro',
    seedRoleKo: 'ARO',
  },
  {
    id: 'ceo-dm',
    badge: '1:1',
    titleKo: 'CEO 1:1 직보',
    titleEn: 'CEO Direct 1:1',
    membersCount: 2,
    isPrivate: true,
    seedKo: '의장님, 언제든 편하게 지시해 주세요. 확인 즉시 담당 부서에 전달해 실행하겠습니다.',
    seedEn: 'Chairman, message me anytime for direct execution and reporting.',
    seedSender: 'Anchor',
    seedSenderId: 'exec-ceo',
    seedRoleKo: 'CEO',
  },
];

const QUICK_MENTIONS = ['Anchor', 'Forge', 'Mirror', 'Prism', 'Canvas', 'Voxel', 'Ledger'];

function mapSimDialogueToRoom(entry: SimDialogueEntry): AinTalkRoomId {
  if (entry.channel === 'CHAIRMAN') return 'ceo-dm';
  if (entry.fromId === 'dept-cto-stitch' || entry.toId === 'dept-cto-stitch') return 'design';
  if (entry.fromId.startsWith('dept-cto-') || entry.fromId === 'exec-cto') return 'product';
  if (entry.fromId.startsWith('dept-aro-') || entry.fromId === 'exec-aro') return 'audit';
  if (entry.fromId.startsWith('dept-ceo-')) return 'finance';
  return 'all-hands';
}

function formatClock(ms: number): string {
  try {
    const d = new Date(ms);
    const h = String(d.getHours()).padStart(2, '0');
    const m = String(d.getMinutes()).padStart(2, '0');
    return `${h}:${m}`;
  } catch {
    return 'LIVE';
  }
}

interface UnifiedChatMessage {
  key: string;
  roomId: AinTalkRoomId;
  senderId: string;
  senderName: string;
  senderRoleKo: string;
  isMe: boolean;
  bodyKo: string;
  bodyEn: string;
  attachmentUrl?: string | null;
  attachmentName?: string | null;
  attachmentMime?: string | null;
  timeLabel: string;
  sortMs: number;
}

export interface AinTalkWidgetProps {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  locale: DevHqLocale;
  skin: DevHqSkinMode;
  chairmanAuthenticated: boolean;
  chairmanToken: string;
  simDialogues: readonly SimDialogueEntry[];
  onFocusActor: (actorId: string) => void;
  onRequestChairmanLogin: () => void;
  onChairmanMessageSent?: (roomId: AinTalkRoomId, text: string) => void;
}

const LAST_READ_STORAGE_KEY = 'devhq_aintalk_last_read_v1';

function readInitialLastReadMap(): Partial<Record<AinTalkRoomId, number>> {
  try {
    const raw = window.localStorage.getItem(LAST_READ_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Partial<Record<AinTalkRoomId, number>> = {};
    for (const r of AIN_TALK_ROOMS) {
      const val = Number(parsed[r.id]);
      if (Number.isFinite(val) && val > 0) out[r.id] = val;
    }
    return out;
  } catch {
    return {};
  }
}

function formatUnreadBadge(count: number): string {
  if (count <= 0) return '';
  return count > 99 ? '99+' : String(count);
}

export const AinTalkWidget: React.FC<AinTalkWidgetProps> = ({
  open,
  onOpen,
  onClose,
  locale,
  skin,
  chairmanAuthenticated,
  chairmanToken,
  simDialogues,
  onFocusActor,
  onRequestChairmanLogin,
  onChairmanMessageSent,
}) => {
  const isKo = locale === 'ko';
  const [view, setView] = useState<'list' | 'chat'>('list');
  const [activeRoomId, setActiveRoomId] = useState<AinTalkRoomId>('all-hands');
  const [serverMessages, setServerMessages] = useState<AinTalkServerMessage[]>([]);
  const [lastReadMap, setLastReadMap] = useState<Partial<Record<AinTalkRoomId, number>>>(
    readInitialLastReadMap
  );
  const [draft, setDraft] = useState('');
  const [mentionOpen, setMentionOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [requestApprovalEmail, setRequestApprovalEmail] = useState<boolean>(true);
  const [approvalNotice, setApprovalNotice] = useState<string | null>(null);
  const [pendingAttachment, setPendingAttachment] = useState<{
    url: string;
    name: string;
    mime: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [sheetHeightVh, setSheetHeightVh] = useState<number>(68);
  const [isSheetDragging, setIsSheetDragging] = useState<boolean>(false);
  const sheetDragRef = useRef<{
    pointerId: number;
    startY: number;
    startVh: number;
    lastDeltaY: number;
  } | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);

  // Poll server messages even while closed so the bottom-right FAB unread badge stays live
  useEffect(() => {
    let cancelled = false;

    const loadMessages = async () => {
      try {
        const headers: Record<string, string> = { Accept: 'application/json' };
        if (chairmanToken) headers['X-Chairman-Token'] = chairmanToken;
        const res = await fetch('/api/dev-hq/ain-talk/messages', {
          credentials: 'include',
          headers,
        });
        if (!res.ok) return;
        const data = (await res.json()) as { ok?: boolean; messages?: AinTalkServerMessage[] };
        if (!cancelled && data.ok && Array.isArray(data.messages)) {
          setServerMessages(data.messages);
        }
      } catch {
        // Keep local sim messages if offline
      }
    };

    void loadMessages();
    const timer = window.setInterval(loadMessages, open ? 6000 : 12000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [open, chairmanAuthenticated, chairmanToken]);

  const messagesByRoom = useMemo(() => {
    const map: Record<AinTalkRoomId, UnifiedChatMessage[]> = {
      'all-hands': [],
      product: [],
      design: [],
      finance: [],
      audit: [],
      'ceo-dm': [],
    };

    for (const room of AIN_TALK_ROOMS) {
      map[room.id].push({
        key: `seed-${room.id}`,
        roomId: room.id,
        senderId: room.seedSenderId,
        senderName: room.seedSender,
        senderRoleKo: room.seedRoleKo,
        isMe: false,
        bodyKo: room.seedKo,
        bodyEn: room.seedEn,
        timeLabel: 'LIVE',
        sortMs: 1,
      });
    }

    // Seed multi-employee cross-team pulse in All-Hands Lounge so every wing is represented
    map['all-hands'].push(
      {
        key: 'seed-all-forge',
        roomId: 'all-hands',
        senderId: 'exec-cto',
        senderName: 'Forge',
        senderRoleKo: 'CTO',
        isMe: false,
        bodyKo: '프로덕트 6개 부서 스튜디오·API 빌드와 실시간 텔레메트리 정상 가동 중입니다.',
        bodyEn: 'All 6 CTO product teams are online with live telemetry and green builds.',
        timeLabel: 'LIVE',
        sortMs: 2,
      },
      {
        key: 'seed-all-prism',
        roomId: 'all-hands',
        senderId: 'dept-cto-stitch',
        senderName: 'Prism',
        senderRoleKo: '디자인',
        isMe: false,
        bodyKo: '디자인 스튜디오에서 Apple HIG 다크모드·투명도 UI 가독성 점검을 완료했습니다.',
        bodyEn: 'Design Studio wrapped the Apple HIG dark mode and opacity contrast polish.',
        timeLabel: 'LIVE',
        sortMs: 3,
      },
      {
        key: 'seed-all-mirror',
        roomId: 'all-hands',
        senderId: 'exec-aro',
        senderName: 'Mirror',
        senderRoleKo: 'ARO',
        isMe: false,
        bodyKo: '인사·감찰실은 전 부서 품질 감사와 CISA 이중 보안 정책을 상시 모니터링합니다.',
        bodyEn: 'ARO Audit is continuously monitoring quality gates and CISA dual-tier access.',
        timeLabel: 'LIVE',
        sortMs: 4,
      }
    );

    for (const entry of simDialogues) {
      const targetRoom = mapSimDialogueToRoom(entry);
      const isPrivateRoom =
        targetRoom === 'finance' || targetRoom === 'audit' || targetRoom === 'ceo-dm';
      if (isPrivateRoom && !chairmanAuthenticated) {
        continue;
      }
      const msg: UnifiedChatMessage = {
        key: `sim-${entry.id}`,
        roomId: targetRoom,
        senderId: entry.fromId,
        senderName: entry.fromName,
        senderRoleKo: entry.fromRoleKo,
        isMe: entry.fromId === 'chairman',
        bodyKo: entry.messageKo,
        bodyEn: entry.messageEn,
        timeLabel: entry.timeLabel,
        sortMs: 1000 + entry.id,
      };
      map[targetRoom].push(msg);

      // Also stream all non-private employee dialogues into All-Hands Lounge so every staff member is visible
      if (!isPrivateRoom && targetRoom !== 'all-hands') {
        map['all-hands'].push({
          ...msg,
          key: `sim-all-${entry.id}`,
          roomId: 'all-hands',
        });
      }
    }

    for (const srv of serverMessages) {
      if (!map[srv.roomId]) continue;
      const srvMsg: UnifiedChatMessage = {
        key: `srv-${srv.id}`,
        roomId: srv.roomId,
        senderId: srv.senderId,
        senderName: srv.senderName,
        senderRoleKo: srv.senderRoleKo,
        isMe: srv.senderKind === 'chairman',
        bodyKo: srv.bodyKo,
        bodyEn: srv.bodyEn,
        attachmentUrl: srv.attachmentUrl || null,
        attachmentName: srv.attachmentName || null,
        attachmentMime: srv.attachmentMime || null,
        timeLabel: formatClock(srv.createdAtMs || Date.now()),
        sortMs: srv.createdAtMs || Date.now(),
      };
      map[srv.roomId].push(srvMsg);

      if (!srv.isPrivate && srv.roomId !== 'all-hands') {
        map['all-hands'].push({
          ...srvMsg,
          key: `srv-all-${srv.id}`,
          roomId: 'all-hands',
        });
      }
    }

    for (const room of AIN_TALK_ROOMS) {
      map[room.id].sort((a, b) => a.sortMs - b.sortMs);
    }
    return map;
  }, [simDialogues, serverMessages, chairmanAuthenticated]);

  const activeRoomMeta =
    AIN_TALK_ROOMS.find((r) => r.id === activeRoomId) || AIN_TALK_ROOMS[0];
  const activeMessages = messagesByRoom[activeRoomId] || [];

  const markRoomRead = (roomId: AinTalkRoomId) => {
    const msgs = messagesByRoom[roomId] || [];
    const maxSortMs = msgs.reduce((acc, m) => (m.sortMs > acc ? m.sortMs : acc), 0);
    const stamp = Math.max(maxSortMs, Date.now());
    setLastReadMap((prev) => {
      if ((prev[roomId] || 0) >= stamp) return prev;
      const next = { ...prev, [roomId]: stamp };
      try {
        window.localStorage.setItem(LAST_READ_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const unreadByRoom = useMemo(() => {
    const counts: Record<AinTalkRoomId, number> = {
      'all-hands': 0,
      product: 0,
      design: 0,
      finance: 0,
      audit: 0,
      'ceo-dm': 0,
    };
    for (const room of AIN_TALK_ROOMS) {
      if (room.isPrivate && !chairmanAuthenticated) continue;
      const lastRead = lastReadMap[room.id] || 0;
      const msgs = messagesByRoom[room.id] || [];
      counts[room.id] = msgs.filter(
        (m) => !m.key.startsWith('seed-') && !m.isMe && m.sortMs > lastRead
      ).length;
    }
    return counts;
  }, [messagesByRoom, lastReadMap, chairmanAuthenticated]);

  const totalUnread = useMemo(
    () =>
      Object.values(unreadByRoom).reduce((sum, n) => sum + n, 0),
    [unreadByRoom]
  );

  useEffect(() => {
    if (open && view === 'chat') {
      markRoomRead(activeRoomId);
      feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [open, view, activeRoomId, activeMessages.length]);

  const handleSheetGrabPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    sheetDragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startVh: sheetHeightVh,
      lastDeltaY: 0,
    };
    setIsSheetDragging(true);
  };

  const handleSheetGrabPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = sheetDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const vh = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 800;
    const deltaY = e.clientY - drag.startY;
    drag.lastDeltaY = deltaY;
    const nextVh = Math.max(18, Math.min(98, drag.startVh - (deltaY / vh) * 100));
    setSheetHeightVh(nextVh);
  };

  const handleSheetGrabPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = sheetDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    sheetDragRef.current = null;
    setIsSheetDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }

    // Dragging down below 30vh or a strong downward swipe collapses right back into the floating icon
    if (sheetHeightVh <= 30 || (drag.lastDeltaY > 120 && sheetHeightVh < 52)) {
      setSheetHeightVh(68);
      onClose();
      return;
    }
    // Snap cleanly to full-top when dragged near the top
    if (sheetHeightVh >= 86) {
      setSheetHeightVh(98);
    }
  };

  const handleToggleFullHeight = () => {
    setSheetHeightVh((prev) => (prev >= 90 ? 68 : 98));
  };

  if (!open) {
    const badgeText = formatUnreadBadge(totalUnread);
    return (
      <button
        type="button"
        className="devhq-aintalk-fab"
        data-devhq-aintalk-fab="true"
        data-devhq-comms-btn="true"
        aria-label={
          totalUnread > 0
            ? isKo
              ? `AIN Talk 사내 메신저 열기 (미확인 ${badgeText}건)`
              : `Open AIN Talk (${badgeText} unread)`
            : isKo
              ? 'AIN Talk 사내 메신저 열기'
              : 'Open AIN Talk messenger'
        }
        onClick={onOpen}
      >
        <span className="devhq-aintalk-fab-dot" aria-hidden="true" />
        <svg
          className="devhq-aintalk-fab-icon"
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
        </svg>
        <span className="devhq-aintalk-fab-label">AIN Talk</span>
        {badgeText && (
          <span className="devhq-aintalk-unread-badge devhq-aintalk-unread-badge--fab" data-devhq-aintalk-unread="true">
            {badgeText}
          </span>
        )}
      </button>
    );
  }

  const handleOpenRoom = (room: AinTalkRoomMeta) => {
    if (room.isPrivate && !chairmanAuthenticated) {
      onRequestChairmanLogin();
      return;
    }
    setActiveRoomId(room.id);
    setView('chat');
    setErrorMsg(null);
    markRoomRead(room.id);
  };

  const handleSelectAttachment = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    try {
      if (file.type.startsWith('image/')) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const img = new Image();
            img.onload = () => {
              const maxDim = 960;
              const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
              const w = Math.max(1, Math.round(img.width * scale));
              const h = Math.max(1, Math.round(img.height * scale));
              const canvas = document.createElement('canvas');
              canvas.width = w;
              canvas.height = h;
              const ctx = canvas.getContext('2d');
              if (!ctx) {
                reject(new Error('Canvas unavailable'));
                return;
              }
              ctx.drawImage(img, 0, 0, w, h);
              const webp = canvas.toDataURL('image/webp', 0.8);
              resolve(webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', 0.82));
            };
            img.onerror = () => reject(new Error('Image decode error'));
            img.src = String(reader.result || '');
          };
          reader.onerror = () => reject(new Error('File read error'));
          reader.readAsDataURL(file);
        });
        if (dataUrl.length > 650_000) {
          setErrorMsg(isKo ? '이미지 크기가 너무 큽니다. 더 작은 이미지를 선택해 주세요.' : 'Image is too large.');
          return;
        }
        setPendingAttachment({ url: dataUrl, name: file.name, mime: file.type || 'image/webp' });
        return;
      }

      if (file.size > 380_000) {
        setErrorMsg(isKo ? '첨부 파일은 380KB 이하만 지원합니다.' : 'Attachments must be under 380KB.');
        return;
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('File read error'));
        reader.readAsDataURL(file);
      });
      setPendingAttachment({
        url: dataUrl,
        name: file.name,
        mime: file.type || 'application/octet-stream',
      });
    } catch {
      setErrorMsg(isKo ? '첨부 파일을 읽지 못했습니다.' : 'Failed to read attachment.');
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if ((!text && !pendingAttachment) || sending) return;
    if (!chairmanAuthenticated) {
      onRequestChairmanLogin();
      return;
    }
    setSending(true);
    setErrorMsg(null);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (chairmanToken) headers['X-Chairman-Token'] = chairmanToken;
      const res = await fetch('/api/dev-hq/ain-talk/messages', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({
          roomId: activeRoomId,
          body: text,
          requestApprovalEmail,
          attachmentUrl: pendingAttachment?.url || null,
          attachmentName: pendingAttachment?.name || null,
          attachmentMime: pendingAttachment?.mime || null,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        approvalEmailSent?: boolean;
        message?: AinTalkServerMessage;
        reply?: AinTalkServerMessage;
      };
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || (isKo ? '전송에 실패했습니다.' : 'Failed to send.'));
      } else {
        setDraft('');
        setPendingAttachment(null);
        setMentionOpen(false);
        if (data.approvalEmailSent) {
          setApprovalNotice(
            isKo ? '✓ 1클릭 승인 이메일 발송 완료' : '✓ 1-click approval email sent'
          );
          window.setTimeout(() => setApprovalNotice(null), 5000);
        }
        const appended: AinTalkServerMessage[] = [];
        if (data.message) appended.push(data.message);
        if (data.reply) appended.push(data.reply);
        if (appended.length > 0) {
          setServerMessages((prev) => [...prev, ...appended]);
        }
        onChairmanMessageSent?.(activeRoomId, text || `[첨부] ${pendingAttachment?.name || ''}`);
      }
    } catch {
      setErrorMsg(isKo ? '네트워크 오류가 발생했습니다.' : 'Network error.');
    } finally {
      setSending(false);
    }
  };

  const isFullExpanded = sheetHeightVh >= 92;

  return (
    <aside
      className={`devhq-aintalk-window ${isSheetDragging ? 'is-dragging' : ''} ${
        isFullExpanded ? 'is-expanded' : ''
      }`}
      data-devhq-aintalk="true"
      data-devhq-aintalk-view={view}
      role="dialog"
      aria-label="AIN Talk"
      style={{ height: `${sheetHeightVh}dvh` }}
    >
      {/* Top Draggable Handle Bar: pull up to top of screen, pull down to minimize to icon */}
      <div
        className="devhq-aintalk-grab-bar devhq-aintalk-grab-bar--top"
        data-devhq-aintalk-grab-top="true"
        role="separator"
        aria-label={isKo ? '위아래로 드래그해 크기 조절 또는 닫기' : 'Drag up to expand or down to minimize'}
        title={isKo ? '위로 끝까지 올리기 · 아래로 내려 아이콘으로 접기' : 'Drag up to expand · down to minimize'}
        onPointerDown={handleSheetGrabPointerDown}
        onPointerMove={handleSheetGrabPointerMove}
        onPointerUp={handleSheetGrabPointerEnd}
        onPointerCancel={handleSheetGrabPointerEnd}
        onDoubleClick={handleToggleFullHeight}
      >
        <span className="devhq-aintalk-grab-pill" aria-hidden="true" />
      </div>

      {/* Header */}
      <div className="devhq-aintalk-head">
        <div className="devhq-aintalk-head-left">
          {view === 'chat' && (
            <button
              type="button"
              className="devhq-aintalk-back-btn"
              data-devhq-aintalk-back="true"
              aria-label={isKo ? '대화방 목록으로' : 'Back to rooms'}
              onClick={() => setView('list')}
            >
              ‹
            </button>
          )}
          <div className="devhq-aintalk-title-wrap">
            <span className="devhq-aintalk-title">
              {view === 'list'
                ? 'AIN Talk'
                : isKo
                  ? activeRoomMeta.titleKo
                  : activeRoomMeta.titleEn}
            </span>
            <span className="devhq-aintalk-sub">
              {view === 'list'
                ? isKo
                  ? '16명 접속 중'
                  : '16 online'
                : isKo
                  ? `${activeRoomMeta.membersCount}명`
                  : `${activeRoomMeta.membersCount} members`}
            </span>
          </div>
        </div>
        <div className="devhq-aintalk-head-actions">
          <button
            type="button"
            className="devhq-aintalk-close-btn"
            aria-label={
              isFullExpanded
                ? isKo
                  ? '기본 크기로'
                  : 'Restore size'
                : isKo
                  ? '최대로 펼치기'
                  : 'Expand to top'
            }
            title={isFullExpanded ? (isKo ? '기본 크기' : 'Restore') : isKo ? '최대로 펼치기' : 'Expand'}
            onClick={handleToggleFullHeight}
          >
            {isFullExpanded ? '▾' : '▴'}
          </button>
          <button
            type="button"
            className="devhq-aintalk-close-btn"
            aria-label={isKo ? 'AIN Talk 아이콘으로 접기' : 'Minimize AIN Talk'}
            onClick={onClose}
          >
            ✕
          </button>
        </div>
      </div>

      {/* Screen 1: KakaoTalk-Style Room List */}
      {view === 'list' ? (
        <div className="devhq-aintalk-room-list" role="list">
          {AIN_TALK_ROOMS.map((room) => {
            const locked = room.isPrivate && !chairmanAuthenticated;
            const roomMsgs = messagesByRoom[room.id] || [];
            const latest = roomMsgs[roomMsgs.length - 1];
            const previewText = locked
              ? isKo
                ? '의장 로그인 후 열람할 수 있습니다'
                : 'Sign in as Chairman to view'
              : latest
                ? isKo
                  ? latest.bodyKo
                  : latest.bodyEn
                : '';

            return (
              <button
                key={room.id}
                type="button"
                role="listitem"
                className={`devhq-aintalk-room-row ${locked ? 'is-locked' : ''}`}
                data-devhq-aintalk-room={room.id}
                onClick={() => handleOpenRoom(room)}
              >
                <span className="devhq-aintalk-room-badge">{room.badge}</span>
                <span className="devhq-aintalk-room-info">
                  <span className="devhq-aintalk-room-top">
                    <span className="devhq-aintalk-room-name">
                      {isKo ? room.titleKo : room.titleEn}
                      {room.isPrivate && ' 🔒'}
                    </span>
                    <span className="devhq-aintalk-room-count">{room.membersCount}</span>
                    <span className="devhq-aintalk-room-time">{latest?.timeLabel || ''}</span>
                  </span>
                  <span className="devhq-aintalk-room-bottom">
                    <span className="devhq-aintalk-room-preview">{previewText}</span>
                    {!locked && unreadByRoom[room.id] > 0 && (
                      <span
                        className="devhq-aintalk-unread-badge"
                        data-devhq-aintalk-room-unread={room.id}
                      >
                        {formatUnreadBadge(unreadByRoom[room.id])}
                      </span>
                    )}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        /* Screen 2: Inside Chatroom */
        <>
          <div className="devhq-aintalk-feed">
            {activeMessages.map((msg) => (
              <div
                key={msg.key}
                className={`devhq-aintalk-msg ${msg.isMe ? 'is-me' : ''}`}
              >
                {!msg.isMe && (
                  <button
                    type="button"
                    className="devhq-aintalk-avatar-btn"
                    title={msg.senderName}
                    onClick={() => onFocusActor(msg.senderId)}
                  >
                    <img
                      src={getPortraitUrl(msg.senderName, skin)}
                      alt={msg.senderName}
                      className="devhq-aintalk-avatar-img"
                    />
                  </button>
                )}
                <div className="devhq-aintalk-bubble-col">
                  {!msg.isMe && (
                    <button
                      type="button"
                      className="devhq-aintalk-sender"
                      onClick={() => onFocusActor(msg.senderId)}
                    >
                      {msg.senderName}
                      {msg.senderRoleKo ? ` · ${msg.senderRoleKo}` : ''}
                    </button>
                  )}
                  <div className="devhq-aintalk-bubble-row">
                    <div className="devhq-aintalk-bubble">
                      <div>{isKo ? msg.bodyKo : msg.bodyEn}</div>
                      {msg.attachmentUrl && msg.attachmentUrl.startsWith('data:image/') && (
                        <a href={msg.attachmentUrl} target="_blank" rel="noreferrer">
                          <img
                            src={msg.attachmentUrl}
                            alt={msg.attachmentName || 'attachment'}
                            className="devhq-aintalk-attach-img"
                          />
                        </a>
                      )}
                      {msg.attachmentUrl && !msg.attachmentUrl.startsWith('data:image/') && (
                        <a
                          href={msg.attachmentUrl}
                          download={msg.attachmentName || 'attachment'}
                          className="devhq-aintalk-attach-file"
                        >
                          📎 {msg.attachmentName || 'attachment'}
                        </a>
                      )}
                    </div>
                    <span className="devhq-aintalk-time">{msg.timeLabel}</span>
                  </div>
                </div>
              </div>
            ))}
            <div ref={feedEndRef} />
          </div>

          {errorMsg && (
            <div className="devhq-aintalk-error" role="alert">
              {errorMsg}
            </div>
          )}

          {mentionOpen && chairmanAuthenticated && (
            <div className="devhq-aintalk-mentions">
              {QUICK_MENTIONS.map((nick) => (
                <button
                  key={nick}
                  type="button"
                  className="devhq-aintalk-mention-pill"
                  onClick={() => {
                    setDraft((prev) => `${prev ? `${prev} ` : ''}@${nick} `);
                    setMentionOpen(false);
                  }}
                >
                  @{nick}
                </button>
              ))}
            </div>
          )}

          {chairmanAuthenticated ? (
            <>
              <div className="devhq-aintalk-approval-row">
                <label className="devhq-aintalk-approval-toggle">
                  <input
                    type="checkbox"
                    checked={requestApprovalEmail}
                    onChange={(e) => setRequestApprovalEmail(e.target.checked)}
                  />
                  <span>
                    {isKo ? '전송 시 1클릭 개발 승인 이메일 받기' : 'Send 1-click dev approval email'}
                  </span>
                </label>
                {approvalNotice && (
                  <span className="devhq-aintalk-approval-notice">{approvalNotice}</span>
                )}
              </div>
              {pendingAttachment && (
                <div className="devhq-aintalk-attach-preview">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    {pendingAttachment.url.startsWith('data:image/') && (
                      <img
                        src={pendingAttachment.url}
                        alt={pendingAttachment.name}
                        className="devhq-aintalk-attach-thumb"
                      />
                    )}
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      📎 {pendingAttachment.name}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="devhq-aintalk-close-btn"
                    style={{ width: 22, height: 22, fontSize: 11 }}
                    aria-label={isKo ? '첨부 취소' : 'Remove attachment'}
                    onClick={() => setPendingAttachment(null)}
                  >
                    ✕
                  </button>
                </div>
              )}
              <form className="devhq-aintalk-composer" onSubmit={handleSend}>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,.pdf,.txt,.md,.json,.csv"
                  style={{ display: 'none' }}
                  onChange={(e) => void handleSelectAttachment(e)}
                />
                <button
                  type="button"
                  className="devhq-aintalk-mention-btn"
                  data-devhq-aintalk-attach-btn="true"
                  aria-label={isKo ? '이미지 · 파일 첨부' : 'Attach image or file'}
                  title={isKo ? '이미지 · 파일 첨부' : 'Attach image or file'}
                  onClick={() => fileInputRef.current?.click()}
                >
                  📎
                </button>
                <button
                  type="button"
                  className="devhq-aintalk-mention-btn"
                  aria-label={isKo ? '직원 멘션' : 'Mention staff'}
                  onClick={() => setMentionOpen((prev) => !prev)}
                >
                  @
                </button>
                <input
                  type="text"
                  className="devhq-aintalk-input"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={isKo ? '의장님 메시지를 입력하세요...' : 'Message the team...'}
                  maxLength={1000}
                />
                <button
                  type="submit"
                  className="devhq-aintalk-send-btn"
                  disabled={sending || (!draft.trim() && !pendingAttachment)}
                >
                  {isKo ? '전송' : 'Send'}
                </button>
              </form>
            </>
          ) : (
            <div className="devhq-aintalk-readonly">
              <span>
                {isKo
                  ? '의장 로그인 후 직접 대화할 수 있습니다'
                  : 'Sign in as Chairman to send messages'}
              </span>
              <button
                type="button"
                className="devhq-aintalk-login-btn"
                onClick={onRequestChairmanLogin}
              >
                {isKo ? '로그인' : 'Sign In'}
              </button>
            </div>
          )}
        </>
      )}
      {/* Bottom Draggable Handle Bar: pull down to minimize back into floating icon */}
      <div
        className="devhq-aintalk-grab-bar devhq-aintalk-grab-bar--bottom"
        data-devhq-aintalk-grab-bottom="true"
        role="separator"
        aria-label={isKo ? '아래로 내려 아이콘으로 접기' : 'Drag down to minimize'}
        title={isKo ? '아래로 내려 아이콘으로 접기' : 'Drag down to minimize'}
        onPointerDown={handleSheetGrabPointerDown}
        onPointerMove={handleSheetGrabPointerMove}
        onPointerUp={handleSheetGrabPointerEnd}
        onPointerCancel={handleSheetGrabPointerEnd}
      >
        <span className="devhq-aintalk-grab-pill" aria-hidden="true" />
      </div>
    </aside>
  );
};

export default AinTalkWidget;
