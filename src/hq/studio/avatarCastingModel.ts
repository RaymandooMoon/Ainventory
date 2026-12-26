/**
 * Pure domain model for the Mooncrew / Executive Suite Avatar Casting Studio (Phase 0).
 * Supports selecting up to 3 desk avatars at once (1st CEO desk, 2nd ARO desk, 3rd CTO desk),
 * pre-selecting existing agents/executives automatically, and computing minimal API diffs.
 */
import type { OfficePackManifest } from '../../office-platform/officePackSchema.ts';
import {
  CREW_PORTRAIT_ROOT,
  CREW_SPRITE_ROOT,
  CREW_SPRITE_VERSION,
  isCrewSpriteKey,
  isExecSpriteKey,
  toActorSpriteKey,
  type ActorSpriteKey,
  type CrewSpriteKey,
} from '../../dev-hq/exec-slice/execCrewSprites.ts';
import { assignCrewSpriteKeys, type MooncrewOfficeAgent } from '../../dev-hq/exec-slice/mooncrewOfficeBridge.ts';

export const MAX_OFFICE_DESK_SLOTS = 3;
export const EXEC_CASTING_STORAGE_KEY = 'invtry_exec_avatar_casting_v1';

export type CastingPose = 'stand' | 'walk' | 'seated';
export type CrewStyleCategory = 'all' | 'formal' | 'casual' | 'creative';
export type CastingToolKind = 'claude' | 'cursor' | 'antigravity' | 'chatgpt' | 'gemini' | 'local' | 'other';

export interface CrewCatalogItem {
  readonly id: CrewSpriteKey;
  readonly name: string;
  readonly outfitKo: string;
  readonly outfitEn: string;
  readonly category: Exclude<CrewStyleCategory, 'all'>;
  readonly descKo: string;
  readonly descEn: string;
}

export interface ExecCatalogItem {
  readonly id: 'anchor' | 'mirror' | 'forge';
  readonly name: string;
  readonly outfitKo: string;
  readonly outfitEn: string;
  readonly descKo: string;
  readonly descEn: string;
}

export interface CastingSlot {
  readonly slotIndex: number;
  readonly agentId: string | null;
  readonly displayName: string;
  readonly toolKind: CastingToolKind;
  readonly character: string | null;
  readonly initialCharacter: string | null;
  readonly defaultSpriteKey: ActorSpriteKey;
  readonly roleBadge?: string;
}

export interface CastingToolOption {
  readonly id: CastingToolKind;
  readonly label: string;
  readonly hintKo: string;
  readonly hintEn: string;
}

export const CASTING_TOOL_OPTIONS: readonly CastingToolOption[] = Object.freeze([
  { id: 'claude', label: 'Claude Code / Desktop', hintKo: '터미널 또는 데스크톱 앱에서 바로 연결', hintEn: 'Connect from terminal or desktop app' },
  { id: 'cursor', label: 'Cursor', hintKo: '원클릭 링크로 서버 추가', hintEn: 'One-click deep link setup' },
  { id: 'antigravity', label: 'Antigravity', hintKo: '워크스페이스 설정으로 연결', hintEn: 'Connect via workspace config' },
  { id: 'gemini', label: 'Gemini', hintKo: '직접 연결 키로 사무실 연동', hintEn: 'Link with direct workspace key' },
  { id: 'chatgpt', label: 'ChatGPT', hintKo: '출시 예정 · 자리 미리 예약', hintEn: 'Coming soon · reserve a desk' },
  { id: 'other', label: '직접 설정', hintKo: '다른 AI 도구 연결', hintEn: 'Connect another AI tool' },
]);

export const CREW_CATALOG_ITEMS: readonly CrewCatalogItem[] = Object.freeze([
  { id: 'aegis', name: 'Aegis', outfitKo: '올리브 재킷', outfitEn: 'Olive jacket', category: 'casual', descKo: '단단하고 믿음직한 현장형 스타일', descEn: 'Grounded field-ready look' },
  { id: 'bridge', name: 'Bridge', outfitKo: '스카프 블레이저', outfitEn: 'Scarf blazer', category: 'formal', descKo: '유연하게 팀을 잇는 세련된 오피스 룩', descEn: 'Refined connector office look' },
  { id: 'canvas', name: 'Canvas', outfitKo: '스트라이프 조끼', outfitEn: 'Striped vest', category: 'creative', descKo: '감각적인 디테일의 스튜디오 스타일', descEn: 'Detail-driven studio look' },
  { id: 'conduit', name: 'Conduit', outfitKo: '니트 스웨터', outfitEn: 'Knit sweater', category: 'casual', descKo: '편안하고 안정감 있는 일상 오피스 룩', descEn: 'Calm everyday knitwear' },
  { id: 'gavel', name: 'Gavel', outfitKo: '핀스트라이프 조끼', outfitEn: 'Pinstripe vest', category: 'formal', descKo: '정확하고 깔끔한 클래식 테일러드 룩', descEn: 'Crisp classic tailoring' },
  { id: 'ledger', name: 'Ledger', outfitKo: '크림 블레이저', outfitEn: 'Cream blazer', category: 'formal', descKo: '차분하고 신뢰감 있는 밝은 포멀 룩', descEn: 'Calm light formal blazer' },
  { id: 'prism', name: 'Prism', outfitKo: '롱 카디건', outfitEn: 'Long cardigan', category: 'creative', descKo: '여유롭고 부드러운 아틀리에 감성', descEn: 'Relaxed atelier styling' },
  { id: 'pulse', name: 'Pulse', outfitKo: '헤드폰', outfitEn: 'Headphones', category: 'creative', descKo: '차분하게 몰입하는 빌더 분위기', descEn: 'Focused builder energy' },
  { id: 'runway', name: 'Runway', outfitKo: '네이비 정장', outfitEn: 'Navy suit', category: 'formal', descKo: '군더더기 없이 단정한 임원 정장 스타일', descEn: 'Sharp executive suiting' },
  { id: 'spark', name: 'Spark', outfitKo: '포니테일', outfitEn: 'Ponytail', category: 'creative', descKo: '빠르고 경쾌하게 움직이는 메이커 스타일', descEn: 'Fast, upbeat maker vibe' },
  { id: 'vault', name: 'Vault', outfitKo: '블랙 집업', outfitEn: 'Black zip-up', category: 'casual', descKo: '실용적이고 미니멀한 다크 테크 룩', descEn: 'Minimal dark techwear' },
  { id: 'voxel', name: 'Voxel', outfitKo: '그레이 후디', outfitEn: 'Grey hoodie', category: 'casual', descKo: '편안하게 코딩에 몰입하는 캐주얼 룩', descEn: 'Relaxed coding hoodie' },
  { id: 'weaver', name: 'Weaver', outfitKo: '레이어드 조끼', outfitEn: 'Layered vest', category: 'creative', descKo: '정돈된 레이어링의 모던 아틀리에 룩', descEn: 'Modern layered vest look' },
]);

export const EXEC_DEFAULT_ITEMS: readonly ExecCatalogItem[] = Object.freeze([
  { id: 'anchor', name: 'Anchor (기본)', outfitKo: 'CEO 기본 의상', outfitEn: 'CEO signature', descKo: '차콜 더블 브레스티드 블레이저', descEn: 'Charcoal double-breasted blazer' },
  { id: 'mirror', name: 'Mirror (기본)', outfitKo: 'ARO 기본 의상', outfitEn: 'ARO signature', descKo: '아이보리 라펠 트렌치 블레이저', descEn: 'Ivory lapel trench blazer' },
  { id: 'forge', name: 'Forge (기본)', outfitKo: 'CTO 기본 의상', outfitEn: 'CTO signature', descKo: '차콜 목넥 아틀리에 블레이저', descEn: 'Charcoal mockneck blazer' },
]);

const DEFAULT_NEW_SLOTS: readonly { name: string; toolKind: CastingToolKind; character: CrewSpriteKey }[] = [
  { name: 'Claude', toolKind: 'claude', character: 'pulse' },
  { name: 'Cursor', toolKind: 'cursor', character: 'prism' },
  { name: 'Scout', toolKind: 'antigravity', character: 'bridge' },
];

const SEAT_LABELS_KO = ['1번 책상', '2번 책상', '3번 책상'] as const;
const SEAT_LABELS_EN = ['Desk 1', 'Desk 2', 'Desk 3'] as const;

export function seatLabelFor(slotIndex: number, lang: 'ko' | 'en'): string {
  const idx = Math.max(0, Math.min(2, slotIndex));
  return lang === 'ko' ? SEAT_LABELS_KO[idx] : SEAT_LABELS_EN[idx];
}

export function normalizeCastingToolKind(raw: string | undefined): CastingToolKind {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'claude' || v === 'claude-code' || v === 'claude-desktop') return 'claude';
  if (v === 'cursor') return 'cursor';
  if (v === 'antigravity') return 'antigravity';
  if (v === 'chatgpt') return 'chatgpt';
  if (v === 'gemini') return 'gemini';
  if (v === 'local') return 'local';
  return 'other';
}

export function buildInitialMooncrewSlots(agents: readonly MooncrewOfficeAgent[]): CastingSlot[] {
  const capped = agents.slice(0, MAX_OFFICE_DESK_SLOTS);
  if (capped.length === 0) {
    const first = DEFAULT_NEW_SLOTS[0];
    return [
      {
        slotIndex: 0,
        agentId: null,
        displayName: first.name,
        toolKind: first.toolKind,
        character: first.character,
        initialCharacter: null,
        defaultSpriteKey: first.character,
      },
    ];
  }
  const resolved = assignCrewSpriteKeys(capped);
  return capped.map((agent, i) => ({
    slotIndex: i,
    agentId: agent.id,
    displayName: agent.displayName,
    toolKind: normalizeCastingToolKind(agent.toolKind),
    character: agent.character && isCrewSpriteKey(agent.character) ? agent.character : null,
    initialCharacter: agent.character && isCrewSpriteKey(agent.character) ? agent.character : null,
    defaultSpriteKey: resolved[i],
  }));
}

export function buildInitialExecutiveSlots(pack: OfficePackManifest): CastingSlot[] {
  return pack.agents.slice(0, MAX_OFFICE_DESK_SLOTS).map((agent, i) => {
    const key = toActorSpriteKey(agent.spriteKey);
    return {
      slotIndex: i,
      agentId: agent.id,
      displayName: agent.nickname || agent.name,
      toolKind: 'other',
      character: key,
      initialCharacter: key,
      defaultSpriteKey: key,
      roleBadge: agent.roleBadge,
    };
  });
}

function pickUnusedCrewDefault(slots: readonly CastingSlot[], preferred: CrewSpriteKey): CrewSpriteKey {
  const used = new Set(slots.map((s) => s.character || s.defaultSpriteKey));
  if (!used.has(preferred)) return preferred;
  return CREW_CATALOG_ITEMS.find((c) => !used.has(c.id))?.id ?? preferred;
}

export function addNextCastingSlot(slots: readonly CastingSlot[], maxSlots = MAX_OFFICE_DESK_SLOTS): CastingSlot[] {
  if (slots.length >= maxSlots) return [...slots];
  const nextIndex = slots.length;
  const preset = DEFAULT_NEW_SLOTS[nextIndex % DEFAULT_NEW_SLOTS.length];
  const chosenChar = pickUnusedCrewDefault(slots, preset.character);
  return [
    ...slots,
    {
      slotIndex: nextIndex,
      agentId: null,
      displayName: preset.name,
      toolKind: preset.toolKind,
      character: chosenChar,
      initialCharacter: null,
      defaultSpriteKey: chosenChar,
    },
  ];
}

export function removeDraftCastingSlot(slots: readonly CastingSlot[], slotIndex: number): CastingSlot[] {
  if (slots.length <= 1) return [...slots];
  const target = slots[slotIndex];
  if (!target || target.agentId !== null) return [...slots];
  return slots
    .filter((_, idx) => idx !== slotIndex)
    .map((slot, idx) => ({ ...slot, slotIndex: idx }));
}

export function updateCastingSlot(
  slots: readonly CastingSlot[],
  slotIndex: number,
  patch: Partial<Pick<CastingSlot, 'displayName' | 'toolKind' | 'character'>>
): CastingSlot[] {
  return slots.map((slot, idx) => (idx === slotIndex ? { ...slot, ...patch } : slot));
}

export interface CastingCommitDiff {
  readonly toCreate: readonly CastingSlot[];
  readonly toUpdateCharacter: readonly { readonly agentId: string; readonly character: string | null }[];
}

export interface CommittedCastingAgent {
  readonly id: string;
  readonly displayName: string;
  readonly toolKind: string;
  readonly character?: string | null;
  readonly slotIndex?: number;
  readonly characterSaved?: boolean;
}

export function canAddCastingSlot(
  mode: 'mooncrew' | 'executive',
  step: 1 | 2 | 3,
  slotCount: number,
  maxSlots = MAX_OFFICE_DESK_SLOTS
): boolean {
  return mode === 'mooncrew' && step !== 3 && slotCount < maxSlots;
}

export function nextTrappedFocusIndex(currentIndex: number, count: number, shiftKey: boolean): number {
  if (count <= 0) return -1;
  if (shiftKey) return currentIndex <= 0 ? count - 1 : currentIndex - 1;
  return currentIndex < 0 || currentIndex >= count - 1 ? 0 : currentIndex + 1;
}

export function computeCastingDiff(slots: readonly CastingSlot[]): CastingCommitDiff {
  const toCreate: CastingSlot[] = [];
  const toUpdateCharacter: { agentId: string; character: string | null }[] = [];
  for (const slot of slots) {
    if (!slot.agentId) {
      toCreate.push(slot);
    } else if (slot.character !== slot.initialCharacter) {
      toUpdateCharacter.push({ agentId: slot.agentId, character: slot.character });
    }
  }
  return { toCreate, toUpdateCharacter };
}

export function hasUncommittedCastingChanges(slots: readonly CastingSlot[]): boolean {
  const diff = computeCastingDiff(slots);
  return diff.toCreate.length > 0 || diff.toUpdateCharacter.length > 0;
}

export function mergeCommittedCastingSlots(
  slots: readonly CastingSlot[],
  created: readonly CommittedCastingAgent[] = [],
  committedSnapshot?: readonly CastingSlot[]
): CastingSlot[] {
  if (!committedSnapshot) {
    let createdIdx = 0;
    return slots.map((slot) => {
      if (!slot.agentId) {
        const matched = created[createdIdx++];
        if (matched?.id) {
          return {
            ...slot,
            agentId: matched.id,
            initialCharacter: slot.character,
          };
        }
        return slot;
      }
      return {
        ...slot,
        initialCharacter: slot.character,
      };
    });
  }
  const snapByAgentId = new Map<string, CastingSlot>();
  const snapDraftBySlotIndex = new Map<number, { snap: CastingSlot; matched?: CommittedCastingAgent }>();
  const usedCreated = new Set<number>();
  for (const snap of committedSnapshot) {
    if (snap.agentId) {
      snapByAgentId.set(snap.agentId, snap);
    } else {
      let matchIdx = created.findIndex((c, i) => !usedCreated.has(i) && c.slotIndex === snap.slotIndex);
      if (matchIdx === -1) {
        matchIdx = created.findIndex((c, i) => !usedCreated.has(i) && c.slotIndex === undefined);
      }
      const matched = matchIdx !== -1 ? (usedCreated.add(matchIdx), created[matchIdx]) : undefined;
      snapDraftBySlotIndex.set(snap.slotIndex, { snap, matched });
    }
  }
  return slots.map((slot) => {
    if (slot.agentId) {
      const snap = snapByAgentId.get(slot.agentId);
      if (!snap) return slot;
      return {
        ...slot,
        initialCharacter: snap.character,
      };
    }
    const draftMatch = snapDraftBySlotIndex.get(slot.slotIndex);
    if (!draftMatch?.matched?.id) return slot;
    return {
      ...slot,
      agentId: draftMatch.matched.id,
      initialCharacter: draftMatch.snap.character,
    };
  });
}

/** Applies only the steps that actually succeeded during a partial save so retries never duplicate agents. */
export function mergePartialCastingSlots(
  slots: readonly CastingSlot[],
  created: readonly CommittedCastingAgent[] = [],
  updatedCharacterAgentIds: readonly string[] = []
): CastingSlot[] {
  const updatedIds = new Set(updatedCharacterAgentIds);
  const usedCreated = new Set<number>();
  return slots.map((slot) => {
    if (!slot.agentId) {
      let matchIdx = created.findIndex((c, i) => !usedCreated.has(i) && c.slotIndex === slot.slotIndex);
      if (matchIdx === -1) {
        matchIdx = created.findIndex((c, i) => !usedCreated.has(i) && c.slotIndex === undefined);
      }
      if (matchIdx !== -1) {
        usedCreated.add(matchIdx);
        const matched = created[matchIdx];
        if (matched?.id) {
          return {
            ...slot,
            agentId: matched.id,
            initialCharacter: matched.characterSaved ? slot.character : slot.initialCharacter,
          };
        }
      }
      return slot;
    }
    if (updatedIds.has(slot.agentId)) {
      return {
        ...slot,
        initialCharacter: slot.character,
      };
    }
    return slot;
  });
}

export function describeCastingCommitError(error: unknown, lang: 'ko' | 'en'): string {
  const code = error instanceof Error ? error.message : '';
  const isKo = lang === 'ko';
  if (code.endsWith('_401')) {
    return isKo
      ? '로그인이 만료되었어요. 페이지를 새로고침하고 Google로 다시 로그인해 주세요.'
      : 'Your sign-in session expired. Refresh the page and sign in with Google again.';
  }
  if (code.endsWith('_403')) {
    return isKo
      ? '권한이 없거나 AI 6명 자리를 모두 채웠어요.'
      : 'You need workspace admin access, or all 6 AI seats are full.';
  }
  if (code.endsWith('_429')) {
    return isKo
      ? '요청이 잠시 몰렸어요. 1분 뒤에 다시 시도해 주세요.'
      : 'Too many requests right now. Wait a minute and try again.';
  }
  return isKo
    ? '저장하지 못했어요. 연결 상태를 확인한 뒤 다시 눌러 주세요.'
    : 'Could not save changes. Check your connection and try again.';
}

export function effectiveSpriteKeyForSlot(slot: CastingSlot): ActorSpriteKey {
  if (slot.character) return toActorSpriteKey(slot.character);
  return slot.defaultSpriteKey;
}

export function resolveCastingPortraitUrl(spriteKey: ActorSpriteKey): string {
  return `${CREW_PORTRAIT_ROOT}/${spriteKey}.webp?v=${CREW_SPRITE_VERSION}`;
}

export function resolveCastingSpriteUrl(spriteKey: ActorSpriteKey, pose: CastingPose): string {
  if (isExecSpriteKey(spriteKey)) {
    const file = pose === 'seated' ? `${spriteKey}-type-0` : pose === 'walk' ? `${spriteKey}-walk-1` : `${spriteKey}-walk-0`;
    return `/assets/dev-hq/exec-slice/sprites-v2/${file}.webp`;
  }
  const suffix = pose === 'walk' ? '-walk' : pose === 'seated' ? '-seated' : '';
  return `${CREW_SPRITE_ROOT}/${spriteKey}${suffix}.webp?v=${CREW_SPRITE_VERSION}`;
}

export function applyExecutiveCastingToPack(
  basePack: OfficePackManifest,
  slots: readonly CastingSlot[]
): OfficePackManifest {
  const byId = new Map(slots.filter((s) => s.agentId).map((s) => [s.agentId!, s]));
  return {
    ...basePack,
    updatedAtIso: new Date().toISOString(),
    agents: basePack.agents.map((agent) => {
      const match = byId.get(agent.id);
      if (!match) return agent;
      const nextKey = effectiveSpriteKeyForSlot(match);
      const isCrew = isCrewSpriteKey(nextKey);
      return {
        ...agent,
        spriteKey: nextKey,
        spriteBasePath: isCrew ? CREW_SPRITE_ROOT : '/assets/dev-hq/exec-slice',
        portraitSrc: resolveCastingPortraitUrl(nextKey),
      };
    }),
  };
}

export function readSavedExecutiveCasting(): Record<string, ActorSpriteKey> {
  try {
    const raw = window.localStorage.getItem(EXEC_CASTING_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, ActorSpriteKey> = {};
    for (const [k, v] of Object.entries(parsed || {})) {
      if (typeof v === 'string' && (isCrewSpriteKey(v) || isExecSpriteKey(v))) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveExecutiveCasting(slots: readonly CastingSlot[]): void {
  try {
    const map: Record<string, ActorSpriteKey> = {};
    for (const slot of slots) {
      if (slot.agentId) map[slot.agentId] = effectiveSpriteKeyForSlot(slot);
    }
    window.localStorage.setItem(EXEC_CASTING_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}
