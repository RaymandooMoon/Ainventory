/**
 * What a view-only reader of the office may see. Items (events, commands, approvals, activity,
 * audit lines) say in `isPrivate` whether they come from a private AIN Talk room.
 */
export const AIN_TALK_PRIVATE_SET = new Set(['finance', 'audit', 'ceo-dm']);

/**
 * Only an item marked `isPrivate: false` is public. Items stored before the mark existed have none,
 * and their text cannot be traced to a room, so they count as private. A private room always wins.
 * @param {any} item
 */
export function isPrivateOfficeItem(item) {
  return item?.isPrivate !== false || AIN_TALK_PRIVATE_SET.has(item.roomId) || AIN_TALK_PRIVATE_SET.has(item.targetZone);
}

/**
 * The item as a view-only reader gets it: null when it is private.
 * @template T
 * @param {T} item
 * @returns {T | null}
 */
export function toViewerItem(item) {
  return isPrivateOfficeItem(item) ? null : item;
}

/** A message always names its room, so an unmarked one is judged by the room. @param {any} message */
export function isPrivateTalkMessage(message) {
  return !message?.roomId || Boolean(message.isPrivate) || AIN_TALK_PRIVATE_SET.has(message.roomId);
}

/** Card fields that are states, counts and times. Everything else may hold a command's or a worker's words. */
const CARD_FACT_KEYS = Object.freeze([
  'id',
  'labelKo',
  'status',
  'connection',
  'connectionCheckedAtIso',
  'ciStatus',
  'waitingCount',
  'waitingTruncated',
  'waitingLabel',
  'metaFileSource',
  'metaFileDate',
  'updatedAtIso',
]);

const CONNECTION_TEXT = Object.freeze({ ok: '연결됨 / Connected', failed: '연결 실패 / Not connected' });

/**
 * An integration card as a view-only reader gets it. The text and link of a card stay only when our own
 * probe measured them (`measuredByProbe`); cards stored before that mark are shown without them.
 * @param {any} card
 */
export function toViewerIntegration(card) {
  if (card?.measuredByProbe === true) return card;
  const facts = Object.fromEntries(CARD_FACT_KEYS.filter((key) => card?.[key] !== undefined).map((key) => [key, card[key]]));
  return {
    ...facts,
    summary: CONNECTION_TEXT[card?.connection] || '연결 확인 전 / Not checked',
    metric: typeof card?.waitingCount === 'number' ? `대기 / Waiting ${card.waitingCount}` : '–',
    externalUrl: null,
  };
}

/** Worker status without the crash message: an error text can repeat the command it ran. @param {any} status */
export function toViewerWorkerStatus(status) {
  return status?.lastCrash ? { ...status, lastCrash: { ...status.lastCrash, message: '' } } : status;
}
