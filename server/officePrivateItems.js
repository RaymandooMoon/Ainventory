/**
 * What a view-only reader of the office may see of items (events, commands, approvals, activity,
 * audit lines) that come from a private AIN Talk room: neither their text nor their room.
 */
export const AIN_TALK_PRIVATE_SET = new Set(['finance', 'audit', 'ceo-dm']);

/**
 * Does this item carry text from a private room? Items made now say so in `isPrivate`. Older ones do not:
 * whatever AIN Talk made, or a worker job sent for approval, without a mark counts as private.
 * Worker progress lines are written without text for private rooms, so they are not marked.
 * @param {any} item
 */
export function isPrivateOfficeItem(item) {
  if (!item || typeof item !== 'object') return false;
  if (typeof item.isPrivate === 'boolean') return item.isPrivate;
  if ([item.sourceApp, item.source, item.kind].includes('ain-talk') || String(item.actor || '').startsWith('ain-talk:')) return true;
  if (item.sourceApp === 'oauth-worker' && item.actionType) return true;
  // The answer to a command that AIN Talk queued (id `cmd_talk_…`).
  return /\bcmd_talk_/.test(`${item.summary || ''} ${item.detail || ''}`);
}

/**
 * The item as a view-only reader gets it: null when it is private, and a private room is never named.
 * @template T
 * @param {T} item
 * @returns {T | null}
 */
export function toViewerItem(item) {
  if (isPrivateOfficeItem(item)) return null;
  return AIN_TALK_PRIVATE_SET.has(/** @type {any} */ (item)?.targetZone) ? { ...item, targetZone: 'desk' } : item;
}
