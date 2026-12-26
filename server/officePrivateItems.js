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
 * The item as a view-only reader gets it: null when it is private. An event that a connector reported may
 * quote a private order, so only its motion is shown (`showMotion`): who moved how, without its words.
 * @param {any} item
 * @returns {any}
 */
export function toViewerItem(item) {
  if (!isPrivateOfficeItem(item)) return item;
  if (item?.showMotion !== true) return null;
  const { id, tenantId, agentId, action, workIntensity, curtainsClosed, lightsMode, deskProps, createdAtIso } = item;
  return {
    id, tenantId, agentId, action, workIntensity, curtainsClosed, lightsMode, deskProps, createdAtIso,
    sourceApp: 'live',
    title: '작업 소식 (내용은 비공개) / Update (words not shown)',
    summary: '',
    externalUrl: null,
  };
}

/**
 * Not for a view-only reader, nor for the prompt of a public answer. An AI answer counts as public only with
 * `fromPublicOnly`: answers stored before that mark could be written with private notes at hand.
 * @param {any} message
 */
export function isPrivateTalkMessage(message) {
  if (!message?.roomId || message.isPrivate || AIN_TALK_PRIVATE_SET.has(message.roomId)) return true;
  return message.senderKind !== 'chairman' && message.fromPublicOnly !== true;
}

/**
 * Is what a worker says about this job private? Only a job made with `publicInputsOnly` in its payload is public:
 * one queued before that mark may have been given private notes.
 * @param {any} job
 */
export function isPrivateWorkerJob(job) {
  return AIN_TALK_PRIVATE_SET.has(job?.roomId) || job?.payload?.publicInputsOnly !== true;
}

/** Card fields that are states, counts and times. Everything else may hold a command, a run title or an address. */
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
 * An integration card as a view-only reader gets it: fixed words and counts, never its text or link.
 * @param {any} card
 */
export function toViewerIntegration(card) {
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
