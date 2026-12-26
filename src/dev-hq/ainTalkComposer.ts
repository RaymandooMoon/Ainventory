import type { EncodedAinTalkAttachment } from './ainTalkA2uiActions.ts';
import type { AinTalkRoomId } from './ainTalkTypes.ts';

export interface RoomDraft {
  readonly text: string;
  readonly attachment: EncodedAinTalkAttachment | null;
}

export type RoomDrafts = Partial<Record<AinTalkRoomId, RoomDraft>>;
const emptyDraft: RoomDraft = { text: '', attachment: null };

export function getRoomDraft(rooms: RoomDrafts, room: AinTalkRoomId): RoomDraft {
  return rooms[room] ?? emptyDraft;
}

export function updateRoomDraft(rooms: RoomDrafts, room: AinTalkRoomId, patch: Partial<RoomDraft>): RoomDrafts {
  return { ...rooms, [room]: { ...getRoomDraft(rooms, room), ...patch } };
}

export function clearSentDraft(rooms: RoomDrafts, room: AinTalkRoomId, sent: RoomDraft): RoomDrafts {
  const current = getRoomDraft(rooms, room);
  return updateRoomDraft(rooms, room, {
    text: current.text === sent.text ? '' : current.text,
    attachment: current.attachment === sent.attachment ? null : current.attachment,
  });
}

/** What to say when the work was accepted but the conversation was not saved. */
export function unsavedRecordNotice(outcome: { readonly recordSaved?: boolean }, isKo: boolean): string | null {
  if (outcome.recordSaved !== false) return null;
  return isKo
    ? '작업은 접수됐지만 이 대화 기록은 저장되지 않았어요. 다시 보내지 않아도 돼요.'
    : 'The work was accepted, but this conversation was not saved. You do not need to send it again.';
}

export function supportsApprovalEmail(normalizedApiBase: string): boolean {
  return normalizedApiBase === '/api/dev-hq/ain-talk';
}

type FileChoices = Partial<Record<AinTalkRoomId, number>>;

/** Every choice or cancel in a room takes the next number. */
export function startFileChoice(choices: FileChoices, room: AinTalkRoomId): number {
  return (choices[room] = (choices[room] ?? 0) + 1);
}

export function isLatestFileChoice(choices: FileChoices, room: AinTalkRoomId, choice: number): boolean {
  return choices[room] === choice;
}

/** After a change of sign-in: every choice made before is out of date. */
export function nextFileChoices(choices: FileChoices): FileChoices {
  return Object.fromEntries(Object.entries(choices).map(([room, choice]) => [room, choice + 1]));
}
