/**
 * src/dev-hq/ainTalkTypes.ts
 * ---------------------------------------------------------------------------
 * Modular types, room definitions, read-state persistence, and CISA-compliant
 * seed A2UI 1.0 surfaces for `/dev` AIN Talk (`UPM-OPS-05`).
 */

import {
  A2UI_PROTOCOL_VERSION,
  ATELIER_CATALOG_ID,
  type A2uiAgentToRendererMessage,
} from '../a2ui/index.ts';
import type { DevHqLocale, SimDialogueEntry } from './devHqTypes.ts';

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
  a2uiMessages?: A2uiAgentToRendererMessage[];
  createdAtMs: number;
  createdAt?: string;
}

export interface AinTalkRoomMeta {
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

export interface UnifiedChatMessage {
  key: string;
  roomId: AinTalkRoomId;
  senderId: string;
  senderName: string;
  senderRoleKo: string;
  isMe: boolean;
  isStaged?: boolean;
  bodyKo: string;
  bodyEn: string;
  attachmentUrl?: string | null;
  attachmentName?: string | null;
  attachmentMime?: string | null;
  a2uiMessages?: A2uiAgentToRendererMessage[];
  timeLabel: string;
  sortMs: number;
}

export const AIN_TALK_ROOMS: ReadonlyArray<AinTalkRoomMeta> = [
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

export const QUICK_MENTIONS = ['Anchor', 'Forge', 'Mirror', 'Prism', 'Canvas', 'Voxel', 'Ledger'];
export const LAST_READ_STORAGE_KEY = 'devhq_aintalk_last_read_v1';

export function mapSimDialogueToRoom(entry: SimDialogueEntry): AinTalkRoomId {
  if (entry.channel === 'CHAIRMAN') return 'ceo-dm';
  if (entry.fromId === 'dept-cto-stitch' || entry.toId === 'dept-cto-stitch') return 'design';
  if (entry.fromId.startsWith('dept-cto-') || entry.fromId === 'exec-cto') return 'product';
  if (entry.fromId.startsWith('dept-aro-') || entry.fromId === 'exec-aro') return 'audit';
  if (entry.fromId.startsWith('dept-ceo-')) return 'finance';
  return 'all-hands';
}

export function formatClock(ms: number): string {
  try {
    const d = new Date(ms);
    const h = String(d.getHours()).padStart(2, '0');
    const m = String(d.getMinutes()).padStart(2, '0');
    return `${h}:${m}`;
  } catch {
    return 'LIVE';
  }
}

export function readInitialLastReadMap(): Partial<Record<AinTalkRoomId, number>> {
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

export function formatUnreadBadge(count: number): string {
  if (count <= 0) return '';
  return count > 99 ? '99+' : String(count);
}

export function countUnreadMessages(
  messages: readonly Pick<UnifiedChatMessage, 'key' | 'isMe' | 'isStaged' | 'sortMs'>[],
  lastReadMs: number
): number {
  return messages.filter(
    (m) => !m.key.startsWith('seed-') && !m.isStaged && !m.isMe && m.sortMs > lastReadMs
  ).length;
}

/**
 * Builds strictly CISA-compliant seed A2UI 1.0 cards for initial room briefing bubbles.
 * Private room cards (`finance`, `audit`) are ONLY constructed when `chairmanAuthenticated` is true.
 */
export function buildSeedRoomA2uiMessages(
  roomId: AinTalkRoomId,
  locale: DevHqLocale,
  chairmanAuthenticated: boolean
): A2uiAgentToRendererMessage[] | undefined {
  const isKo = locale === 'ko';

  if (roomId === 'all-hands') {
    return [
      {
        version: A2UI_PROTOCOL_VERSION,
        createSurface: {
          surfaceId: `seed_aintalk_all_hands_${locale}`,
          catalogId: ATELIER_CATALOG_ID,
          sendDataModel: false,
          components: [
            { id: 'root', component: 'Column', gap: 'sm', children: ['metrics', 'focus_btn'] },
            { id: 'metrics', component: 'AtelierMetricStrip', metrics: { '@path': '/metrics' } },
            {
              id: 'focus_btn',
              component: 'Button',
              variant: 'secondary',
              actionName: 'focusDevHqActor',
              label: isKo ? '사옥에서 바로 보기' : 'Focus in Office',
              payload: { actorId: 'exec-ceo', actorName: 'Anchor' },
            },
          ],
          dataModel: {
            metrics: [
              { label: isKo ? '접속 인원' : 'Online Staff', value: isKo ? '16명' : '16' },
              { label: isKo ? '이사회 의결' : 'Board Weight', value: '18.0x' },
              { label: isKo ? '보안 계층' : 'Access Tier', value: chairmanAuthenticated ? 'Tier-2' : 'Tier-1' },
            ],
          },
        },
      },
    ];
  }

  if (roomId === 'finance' && chairmanAuthenticated) {
    return [
      {
        version: A2UI_PROTOCOL_VERSION,
        createSurface: {
          surfaceId: `seed_aintalk_finance_${locale}`,
          catalogId: ATELIER_CATALOG_ID,
          sendDataModel: false,
          components: [
            { id: 'root', component: 'Column', gap: 'sm', children: ['metrics', 'focus_btn'] },
            { id: 'metrics', component: 'AtelierMetricStrip', metrics: { '@path': '/metrics' } },
            {
              id: 'focus_btn',
              component: 'Button',
              variant: 'secondary',
              actionName: 'focusDevHqActor',
              label: isKo ? '사옥에서 바로 보기' : 'Focus in Office',
              payload: { actorId: 'dept-ceo-finance', actorName: 'Ledger' },
            },
          ],
          dataModel: {
            metrics: [
              { label: isKo ? '총마진 방어선' : 'Margin Guard', value: '65.0%+' },
              { label: isKo ? '목표 마진율' : 'Target Margin', value: '68.4%', tone: 'low' },
              { label: isKo ? '목표 대비' : 'vs Guard', value: '+3.4%p', tone: 'low' },
            ],
          },
        },
      },
    ];
  }

  return undefined;
}

/**
 * Merges static room seeds, live simulation dialogues, and persisted server messages
 * per room with strict CISA Tier-1 private-room filtering.
 */
export function buildAinTalkMessagesByRoom(params: {
  readonly simDialogues: readonly SimDialogueEntry[];
  readonly serverMessages: readonly AinTalkServerMessage[];
  readonly chairmanAuthenticated: boolean;
  readonly locale: DevHqLocale;
}): Record<AinTalkRoomId, UnifiedChatMessage[]> {
  const { simDialogues, serverMessages, chairmanAuthenticated, locale } = params;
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
      isStaged: true,
      bodyKo: room.seedKo,
      bodyEn: room.seedEn,
      a2uiMessages: buildSeedRoomA2uiMessages(room.id, locale, chairmanAuthenticated),
      timeLabel: '',
      sortMs: 1,
    });
  }

  map['all-hands'].push(
    {
      key: 'seed-all-forge',
      roomId: 'all-hands',
      senderId: 'exec-cto',
      senderName: 'Forge',
      senderRoleKo: 'CTO',
      isMe: false,
      isStaged: true,
      bodyKo: '프로덕트 6개 부서 스튜디오·API 빌드와 실시간 텔레메트리 정상 가동 중입니다.',
      bodyEn: 'All 6 CTO product teams are online with live telemetry and green builds.',
      timeLabel: '',
      sortMs: 2,
    },
    {
      key: 'seed-all-prism',
      roomId: 'all-hands',
      senderId: 'dept-cto-stitch',
      senderName: 'Prism',
      senderRoleKo: '디자인',
      isMe: false,
      isStaged: true,
      bodyKo: '디자인 스튜디오에서 Apple HIG 다크모드·투명도 UI 가독성 점검을 완료했습니다.',
      bodyEn: 'Design Studio wrapped the Apple HIG dark mode and opacity contrast polish.',
      timeLabel: '',
      sortMs: 3,
    },
    {
      key: 'seed-all-mirror',
      roomId: 'all-hands',
      senderId: 'exec-aro',
      senderName: 'Mirror',
      senderRoleKo: 'ARO',
      isMe: false,
      isStaged: true,
      bodyKo: '인사·감찰실은 전 부서 품질 감사와 CISA 이중 보안 정책을 상시 모니터링합니다.',
      bodyEn: 'ARO Audit is continuously monitoring quality gates and CISA dual-tier access.',
      timeLabel: '',
      sortMs: 4,
    }
  );

  for (const entry of simDialogues) {
    const targetRoom = mapSimDialogueToRoom(entry);
    const isPrivateRoom =
      targetRoom === 'finance' || targetRoom === 'audit' || targetRoom === 'ceo-dm';
    if (isPrivateRoom && !chairmanAuthenticated) continue;
    const msg: UnifiedChatMessage = {
      key: `sim-${entry.id}`,
      roomId: targetRoom,
      senderId: entry.fromId,
      senderName: entry.fromName,
      senderRoleKo: entry.fromRoleKo,
      isMe: entry.fromId === 'chairman',
      isStaged: true,
      bodyKo: entry.messageKo,
      bodyEn: entry.messageEn,
      timeLabel: entry.timeLabel,
      sortMs: 1000 + entry.id,
    };
    map[targetRoom].push(msg);
    if (!isPrivateRoom && targetRoom !== 'all-hands') {
      map['all-hands'].push({ ...msg, key: `sim-all-${entry.id}`, roomId: 'all-hands' });
    }
  }

  const seenServerIds = new Set<number>();
  for (const srv of serverMessages) {
    if (seenServerIds.has(srv.id)) continue;
    seenServerIds.add(srv.id);
    if (!map[srv.roomId]) continue;
    const isPrivateSrv =
      srv.isPrivate ||
      srv.roomId === 'finance' ||
      srv.roomId === 'audit' ||
      srv.roomId === 'ceo-dm';
    if (isPrivateSrv && !chairmanAuthenticated) continue;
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
      a2uiMessages:
        Array.isArray(srv.a2uiMessages) && srv.a2uiMessages.length > 0
          ? srv.a2uiMessages
          : undefined,
      timeLabel: formatClock(srv.createdAtMs || Date.now()),
      sortMs: srv.createdAtMs || Date.now(),
    };
    map[srv.roomId].push(srvMsg);
    if (!isPrivateSrv && srv.roomId !== 'all-hands') {
      map['all-hands'].push({ ...srvMsg, key: `srv-all-${srv.id}`, roomId: 'all-hands' });
    }
  }

  for (const room of AIN_TALK_ROOMS) {
    map[room.id].sort((a, b) => a.sortMs - b.sortMs);
  }
  return map;
}
