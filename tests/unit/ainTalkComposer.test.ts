import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clearSentDraft,
  getRoomDraft,
  isLatestFileChoice,
  nextFileChoices,
  startFileChoice,
  supportsApprovalEmail,
  unsavedRecordNotice,
  updateRoomDraft,
} from '../../src/dev-hq/ainTalkComposer.ts';
import { ainTalkLengthError } from '../../src/shared/ainTalkLength.js';

const file = { name: 'report.pdf', mime: 'application/pdf', url: 'data:application/pdf,' };

test('a file finishing after a room switch stays with the original private draft', () => {
  const privateDraft = updateRoomDraft({}, 'finance', { text: 'private' });
  assert.deepEqual(getRoomDraft(privateDraft, 'all-hands'), { text: '', attachment: null });
  const publicDraft = updateRoomDraft(privateDraft, 'all-hands', { text: 'public' });
  const rooms = updateRoomDraft(publicDraft, 'finance', { attachment: file });
  assert.deepEqual(getRoomDraft(rooms, 'all-hands'), { text: 'public', attachment: null });
  const sent = getRoomDraft(rooms, 'finance');
  assert.deepEqual(sent, { text: 'private', attachment: file });
  const after = clearSentDraft(rooms, 'finance', sent);
  assert.deepEqual(getRoomDraft(after, 'finance'), { text: '', attachment: null });
  assert.equal(getRoomDraft(after, 'all-hands').text, 'public');
});

test('send completion clears matching fields independently and preserves a reselected file', () => {
  const sent = { text: ' first ', attachment: file };
  const rooms = { finance: sent };
  const edited = updateRoomDraft(rooms, 'finance', { text: 'next' });
  const replaced = updateRoomDraft(rooms, 'finance', { attachment: { ...file } });
  assert.deepEqual(clearSentDraft(edited, 'finance', sent).finance, { text: 'next', attachment: null });
  assert.deepEqual(clearSentDraft(replaced, 'finance', sent).finance, { text: '', attachment: file });
  const both = updateRoomDraft(replaced, 'finance', { text: 'next' });
  assert.deepEqual(clearSentDraft(both, 'finance', sent), both);
});

test('approval email is available only on the supporting HQ endpoint', () => {
  assert.equal(supportsApprovalEmail('/api/office-platform/v1/tenants/invtry-hq/ain-talk'), false);
  assert.equal(supportsApprovalEmail('/api/dev-hq/ain-talk'), true);
});

test('the message limit accepts 1000 characters and explains rejection in both languages', () => {
  const full = '가'.repeat(1000);
  assert.equal(ainTalkLengthError(full, 'ko'), null);
  assert.match(ainTalkLengthError(full + '나', 'ko') ?? '', /1000자/);
  assert.match(ainTalkLengthError(full + 'a', 'en') ?? '', /1000 characters/);
});

test('a slower first file loses to a later choice or a cancel, in its own room only', () => {
  const choices = {};
  const slow = startFileChoice(choices, 'finance');
  const other = startFileChoice(choices, 'all-hands');
  const later = startFileChoice(choices, 'finance');
  assert.equal(isLatestFileChoice(choices, 'finance', slow), false);
  assert.equal(isLatestFileChoice(choices, 'finance', later), true);
  assert.equal(isLatestFileChoice(choices, 'all-hands', other), true);
  startFileChoice(choices, 'finance');
  assert.equal(isLatestFileChoice(choices, 'finance', later), false);
});

test('a file still being read when the sign-in ends never comes back, also with the same token', () => {
  const before = {};
  const reading = startFileChoice(before, 'finance');
  const after = nextFileChoices(before);
  assert.equal(isLatestFileChoice(after, 'finance', reading), false);
  assert.equal(isLatestFileChoice(after, 'finance', startFileChoice(after, 'finance')), true);
});

test('accepted work whose conversation was not saved is said so, and never asks to send again', () => {
  assert.equal(unsavedRecordNotice({}, true), null);
  assert.equal(unsavedRecordNotice({ recordSaved: true }, false), null);
  assert.match(unsavedRecordNotice({ recordSaved: false }, true)!, /저장되지 않았어요.*다시 보내지 않아도/);
  assert.match(unsavedRecordNotice({ recordSaved: false }, false)!, /not saved.*do not need to send it again/);
});
