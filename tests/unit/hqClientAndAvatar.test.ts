// [UPM-HQ-02][UPM-HQ-04][UPM-HQ-05] Mooncrew client events, avatar catalog, pixel pack, connect snippets, charm & view flag
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hqAgentEventKey, mergeHqAgentEvents, readHqAgentEvent } from '../../src/shared/hqAgentEvent.ts';
import type { HqAgentEvent } from '../../src/shared/hqAgentEvent.ts';
import { describeHqAvatarCatalogForAi, normalizeHqPartId, validateHqAppearance } from '../../src/shared/hqAvatarCatalog.js';
import { buildAvatarDrawPlan, createAvatarCompositor } from '../../src/hq/avatar/avatarCompositor.ts';
import { composePixelAvatar, toPixelLook } from '../../src/hq/avatar/pixelAvatar.ts';
import { PIXEL_H, PIXEL_W, layerToRgba } from '../../src/hq/avatar/pixelCanvas.ts';
import {
  PIXEL_PACK_CHUNK_BYTES,
  PIXEL_PACK_MAX_BYTES,
  buildPixelAvatarPack,
  chunkPixelAvatarPack,
  decodePixelAvatarPackToRgba,
  validatePixelAvatarPack,
} from '../../src/hq/avatar/pixelAvatarPack.ts';
import {
  clearPixelAvatarPackCache,
  readCachedPixelAvatarPack,
  writeCachedPixelAvatarPack,
} from '../../src/hq/avatar/pixelAvatarPackCache.ts';
import { buildConnectSnippets, buildMcpUrl, maskToken } from '../../src/hq/connect/connectSnippets.ts';
import { buildCharmActivity, computeCharmProgress, countPendingApprovals, deriveCharmMood } from '../../src/hq/charm/charmModel.ts';
import type { CharmApproval, CharmAuditEntry, CharmUsageRow } from '../../src/hq/charm/charmModel.ts';
import { buildCharmPackSummary } from '../../src/hq/charm/charmPack.ts';
import { charmDecisionError } from '../../src/hq/charm/charmApi.ts';
import { formatDemoTime, resolveDemoStep } from '../../src/hq/demoData.ts';
import { fillLegalText, parseLegalMarkdown } from '../../src/hq/legal/legalMarkdown.ts';
import { resolveHqView } from '../../src/hq/hqView.ts';
const TRUSTED = { trustedMeasuredSources: ['check-runner', 'runner'] } as const;
const ev = (over: Record<string, unknown> = {}) => ({
  v: 1,
  id: 'e1',
  at: '2026-01-01T09:00:00Z',
  source: { kind: 'measured', name: 'check-runner' },
  task: 't',
  state: 'started',
  evidence: [],
  unknown: [],
  next: 'none',
  ...over,
});
const me = (
  id: string,
  at: string,
  state: HqAgentEvent['state'],
  over: Partial<HqAgentEvent> = {}
): HqAgentEvent => ({
  v: 1,
  id,
  at,
  source: { kind: 'staged', name: 's' },
  task: 't',
  state,
  evidence: [],
  unknown: [],
  ...over,
});
function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear() { map.clear(); },
    getItem(k: string) { return map.get(k) ?? null; },
    key(i: number) { return [...map.keys()][i] ?? null; },
    removeItem(k: string) { map.delete(k); },
    setItem(k: string, v: string) { map.set(k, v); },
  };
}
test('[UPM-HQ-04] never lets an event call itself measured without caller trust', () => {
  const cases: Array<[Record<string, unknown>, { trustedMeasuredSources: readonly string[] } | undefined, string, string, string[]]> = [
    [ev(), undefined, 'self_reported', 'check-runner', ['source']],
    [ev({ state: 'done', evidence: [{ label: 'x' }] }), undefined, 'self_reported', 'check-runner', ['source', 'evidence']],
    [ev(), { trustedMeasuredSources: [] }, 'self_reported', 'check-runner', ['source']],
    [ev(), { trustedMeasuredSources: ['other'] }, 'self_reported', 'check-runner', ['source']],
    [ev(), { trustedMeasuredSources: ['Check-Runner'] }, 'self_reported', 'check-runner', ['source']],
    [ev({ source: { kind: 'measured', name: ' check-runner ' } }), TRUSTED, 'self_reported', 'check-runner', ['source']],
    [ev({ source: { kind: 'measured', name: '  ' } }), { trustedMeasuredSources: ['unknown'] }, 'self_reported', 'unknown', ['source']],
    [ev({ source: { kind: 'self_reported', name: 'check-runner' } }), TRUSTED, 'self_reported', 'check-runner', []],
    [ev({ source: { kind: 'staged', name: 'check-runner' } }), TRUSTED, 'staged', 'check-runner', []],
    [ev({ state: 'done', evidence: [{ label: 'ok' }] }), TRUSTED, 'measured', 'check-runner', []],
  ];
  for (const [input, opts, kind, name, unknown] of cases) {
    const r = readHqAgentEvent(input, opts);
    assert.ok(r.ok);
    assert.deepEqual([r.event.source, r.event.unknown], [{ kind, name }, unknown]);
  }
});
test('[UPM-HQ-04] never turns failed into done when fields are missing or invalid', () => {
  assert.deepEqual(readHqAgentEvent({ v: 1, id: 'fail-1', state: 'failed' }), {
    ok: true,
    event: {
      v: 1,
      id: 'fail-1',
      at: 'unknown',
      source: { kind: 'unknown', name: 'unknown' },
      task: 'unknown',
      state: 'failed',
      evidence: [],
      unknown: ['unknown_list', 'time', 'source', 'task', 'evidence', 'next'],
    },
  });
});
test('[UPM-HQ-04] rejects malformed envelopes and flags invalid source, unverified done, or blank/mixed lists', () => {
  const cases: Array<[Record<string, unknown>, string[], HqAgentEvent['evidence']]> = [
    [ev({ unknown: ['', '   '], evidence: [{ label: 'ok' }] }), ['unknown_list'], [{ label: 'ok' }]],
    [ev({ unknown: ['cause', 123] }), ['cause', 'unknown_list'], []],
    [ev({ evidence: ['', '   '] }), ['evidence'], []],
    [ev({ evidence: [{ label: '' }, { label: '   ' }] }), ['evidence'], []],
    [
      ev({
        evidence: [{ label: 'good' }, { label: '' }, 'bad-item'],
        next: 'ship_it',
        unknown: ['cause', 'cause', ''],
      }),
      ['cause', 'evidence', 'next'],
      [{ label: 'good' }],
    ],
    [ev({ state: 'finished', at: '2026-02-30T00:00:00Z' }), ['time', 'state'], []],
    [ev({ state: 'done', source: { kind: 'measured', name: 'runner' }, evidence: [] }), ['evidence'], []],
    [
      ev({ state: 'done', source: { kind: 'self_reported', name: 'helper' }, evidence: [{ label: 'note' }] }),
      ['evidence'],
      [{ label: 'note' }],
    ],
    [
      ev({ state: 'done', source: { kind: 'staged', name: 'helper' }, evidence: [{ label: 'note' }] }),
      ['evidence'],
      [{ label: 'note' }],
    ],
    [
      ev({ state: 'done', source: { kind: 'not_connected', name: 'helper' }, evidence: [{ label: 'note' }] }),
      ['evidence'],
      [{ label: 'note' }],
    ],
    [ev({ state: 'stopped', evidence: 'bad', next: 'ship' }), ['evidence', 'next'], []],
  ];
  for (const [input, unknown, evidence] of cases) {
    const r = readHqAgentEvent(input, TRUSTED);
    assert.ok(r.ok);
    assert.deepEqual([r.event.unknown, r.event.evidence], [unknown, evidence]);
  }
  for (const badSource of [undefined, null, 'bot', [], { kind: 'guess', name: 'x' }]) {
    const r = readHqAgentEvent(ev({ source: badSource }), TRUSTED);
    assert.ok(r.ok);
    assert.equal(r.event.source.kind, 'unknown');
    assert.ok(r.event.unknown.includes('source'));
  }
  const blankSource = readHqAgentEvent(ev({ source: { kind: 'self_reported', name: '  ' } }), TRUSTED);
  assert.ok(blankSource.ok);
  assert.deepEqual(blankSource.event.source, { kind: 'self_reported', name: 'unknown' });
  assert.ok(blankSource.event.unknown.includes('source'));
  for (const bad of [null, undefined, 'str', 42, []]) assert.equal(readHqAgentEvent(bad).ok, false);
  for (const v of [2, undefined]) assert.deepEqual(readHqAgentEvent(ev({ v })), { ok: false, reason: 'EVENT_UNSUPPORTED_VERSION' });
  for (const id of ['  ', 123]) assert.deepEqual(readHqAgentEvent(ev({ id })), { ok: false, reason: 'EVENT_INVALID_ID' });
});
test('[UPM-HQ-04] keys events by source name and id, deduplicates without mutating, and downgrades trust on conflicts', () => {
  assert.notEqual(
    hqAgentEventKey({ source: { kind: 'staged', name: 'a:b' }, id: 'c' }),
    hqAgentEventKey({ source: { kind: 'staged', name: 'a' }, id: 'b:c' })
  );
  const input = [
    me('e1', '2026-01-01T09:00:00Z', 'started', { source: { kind: 'staged', name: 'alpha' } }),
    me('e1', '2026-01-01T09:00:00Z', 'failed', { source: { kind: 'staged', name: 'beta' } }),
    me('dup', '2026-01-01T09:05:00Z', 'working', { evidence: [{ label: 'new' }] }),
    me('dup', '2026-01-01T09:02:00Z', 'started', { evidence: [{ label: 'old' }] }),
    me('x', '2026-01-01T09:00:00Z', 'started', { next: 'wait' }),
    me('x', '2026-01-01T18:00:00+09:00', 'failed', { next: 'retry' }),
    me('u', 'unknown', 'done'),
    me('u', 'unknown', 'failed'),
  ];
  const snapshot = JSON.stringify(input);
  const merged = mergeHqAgentEvents(input);
  assert.equal(JSON.stringify(input), snapshot);
  assert.deepEqual(merged.map((e) => [e.source.name, e.id, e.state, e.unknown]), [
    ['alpha', 'e1', 'started', []],
    ['beta', 'e1', 'failed', []],
    ['s', 'x', 'unknown', ['conflict', 'next']],
    ['s', 'dup', 'working', []],
    ['s', 'u', 'unknown', ['conflict', 'next']],
  ]);
  const conflictCases: Array<{
    events: HqAgentEvent[];
    expectedSourceKind: HqAgentEvent['source']['kind'];
    expectedState: HqAgentEvent['state'];
    expectedConflict: boolean;
  }> = [
    {
      events: [
        me('r', '2026-01-01T09:00:00Z', 'working', { evidence: [{ label: 'n', ref: 'r1' }] }),
        me('r', '2026-01-01T09:00:00Z', 'working', { evidence: [{ label: 'n', ref: 'r2' }] }),
      ],
      expectedSourceKind: 'staged',
      expectedState: 'working',
      expectedConflict: true,
    },
    {
      events: [
        me('t', '2026-01-01T09:00:00Z', 'working', { task: 'build', next: 'wait' }),
        me('t', '2026-01-01T09:00:00Z', 'working', { task: 'deploy', next: 'wait' }),
      ],
      expectedSourceKind: 'staged',
      expectedState: 'working',
      expectedConflict: true,
    },
    {
      events: [
        me('src', '2026-01-01T09:00:00Z', 'done', { source: { kind: 'measured', name: 'ci' }, next: 'none' }),
        me('src', '2026-01-01T09:00:00Z', 'done', { source: { kind: 'self_reported', name: 'ci' }, next: 'none' }),
      ],
      expectedSourceKind: 'self_reported',
      expectedState: 'done',
      expectedConflict: true,
    },
    {
      events: [
        me('s2', '2026-01-01T09:00:00Z', 'working', { source: { kind: 'self_reported', name: 'ci' }, next: 'wait' }),
        me('s2', '2026-01-01T09:00:00Z', 'working', { source: { kind: 'staged', name: 'ci' }, next: 'wait' }),
      ],
      expectedSourceKind: 'staged',
      expectedState: 'working',
      expectedConflict: true,
    },
    {
      events: [
        me('unk', '2026-01-01T09:00:00Z', 'working', { unknown: ['a'], next: 'wait' }),
        me('unk', '2026-01-01T09:00:00Z', 'working', { unknown: ['b'], next: 'wait' }),
      ],
      expectedSourceKind: 'staged',
      expectedState: 'working',
      expectedConflict: true,
    },
    {
      events: [
        me('z', '2026-01-01T09:01:00Z', 'started', { evidence: [{ label: 'z1' }] }),
        me('z', '2026-01-01T09:01:00Z', 'needs_approval', { evidence: [{ label: 'z2' }] }),
        me('z', '2026-01-01T09:01:00Z', 'unknown', { evidence: [{ label: 'z1' }, { label: 'z2' }] }),
      ],
      expectedSourceKind: 'staged',
      expectedState: 'unknown',
      expectedConflict: true,
    },
  ];
  for (const conflictCase of conflictCases) {
    const mergedConflict = mergeHqAgentEvents(conflictCase.events)[0];
    assert.equal(mergedConflict.source.kind, conflictCase.expectedSourceKind);
    assert.equal(mergedConflict.state, conflictCase.expectedState);
    assert.equal(mergedConflict.unknown.includes('conflict'), conflictCase.expectedConflict);
  }
  const clean = mergeHqAgentEvents([
    me('ok', '2026-01-01T09:00:00Z', 'working', { evidence: [{ label: 'a' }, { label: 'b' }], next: 'wait' }),
    me('ok', '2026-01-01T09:00:00Z', 'working', { evidence: [{ label: 'b' }, { label: 'a' }], next: 'wait' }),
    me('vt', '2026-01-01T09:00:00Z', 'failed'),
    me('vt', 'unknown', 'done'),
    me('w', '2026-01-01T09:02:00Z', 'started'),
    me('w', '2026-01-01T09:02:00Z', 'failed'),
    me('w', '2026-01-01T09:03:00Z', 'working'),
  ]);
  assert.deepEqual(clean.map((e) => [e.id, e.state, e.unknown]), [['ok', 'working', []], ['vt', 'failed', []], ['w', 'working', []]]);
});
test('[UPM-HQ-04] demo steps stay staged with unverified done evidence and safe DemoPage marks', () => {
  for (const lang of ['en', 'ko'] as const) {
    for (const step of [1, 2, 3, 4, 5] as const) assert.equal(resolveDemoStep(step, 'pending', lang).event.source.kind, 'staged');
    const done = resolveDemoStep(5, 'approved', lang).event;
    assert.equal(done.source.kind, 'staged');
    assert.ok(done.unknown.includes('evidence'));
    assert.equal(resolveDemoStep(5, 'declined', lang).event.state, 'stopped');
  }
  for (const bad of ['unknown', '', '2026-02-30T00:00:00Z', '2026-01-01T25:00:00Z']) assert.equal(formatDemoTime(bad), '?');
  const pageSrc = readFileSync(new URL('../../src/hq/DemoPage.tsx', import.meta.url), 'utf8');
  const cssSrc = readFileSync(new URL('../../src/hq/demo.css', import.meta.url), 'utf8');
  assert.match(pageSrc, /if \(num > step\)/);
  assert.match(pageSrc, /className="is-future"/);
  assert.match(pageSrc, /<SourceShapeSvg kind="staged" size=\{18\} \/>\s*<UiIcon kind="flask" size=\{18\} \/>/);
  assert.doesNotMatch(pageSrc, /<StateShapeSvg state="done" size=\{20\} onDark \/>/);
  assert.doesNotMatch(pageSrc, /<StateShapeSvg state="failed" size=\{20\} \/>/);
  assert.match(pageSrc, /dateTime=\{parseHqAgentEventTime\(event\.at\) !== null \? event\.at : undefined\}/);
  assert.match(cssSrc, /\.hq-demo-card\s*\{[^}]*border:\s*3px dashed/);
  assert.match(cssSrc, /\.hq-demo-banner\s*\{[^}]*border:\s*2px dashed/);
  assert.doesNotMatch(cssSrc, /\.hq-demo\.is-wordless \.hq-demo-banner\s*\{[^}]*[^-]width:\s*44px/);
});
test('[UPM-HQ-02] renamed outfits (D8, 12/17) still validate and come back with the new id', () => {
  assert.deepEqual(
    validateHqAppearance({ body: 'skin-1', outfit: 'knit', hair: 'bob', accessory: 'none', hat: 'x' }),
    { ok: true, appearance: { body: 'skin-1', outfit: 'cardigan', hair: 'bob', accessory: 'none' } }
  );
  const renameCases = [
    ['outfit', 'overalls', 'apron'],
    ['outfit', 'track-jacket', 'varsity'],
    ['outfit', 'shirt-tie', 'flannel'],
    ['hair', 'bob', 'bob'],
  ] as const;
  for (const [layer, oldId, want] of renameCases) {
    assert.equal(normalizeHqPartId(layer, oldId), want);
  }
  assert.deepEqual(validateHqAppearance(null), { ok: false, error: 'APPEARANCE_REQUIRED' });
  assert.deepEqual(validateHqAppearance([]), { ok: false, error: 'APPEARANCE_REQUIRED' });
  assert.deepEqual(
    validateHqAppearance({ body: 'skin-1', outfit: 'blazer', hair: 'bob' }),
    { ok: false, error: 'APPEARANCE_UNKNOWN_ACCESSORY' }
  );
  assert.deepEqual(Object.keys(describeHqAvatarCatalogForAi().outfit[0]).sort(), ['id', 'label', 'tags']);
});
test('[UPM-HQ-02] buildAvatarDrawPlan skips none, rejects unknown parts/poses, and compositor caches', async () => {
  const base = { body: 'skin-1', outfit: 'hoodie', hair: 'bob' };
  const layers = (accessory: string) => buildAvatarDrawPlan({ ...base, accessory }, 'idle').map((step) => step.layer);
  assert.deepEqual([layers('none'), layers('glasses')], [['body', 'outfit', 'hair'], ['body', 'outfit', 'hair', 'accessory']]);
  assert.throws(() => buildAvatarDrawPlan({ ...base, accessory: 'none', hair: 'mohawk' }, 'idle'), /APPEARANCE_UNKNOWN_HAIR/);
  assert.throws(() => buildAvatarDrawPlan({ ...base, accessory: 'none' }, 'dance' as never), /AVATAR_UNKNOWN_POSE/);
  let surfaces = 0;
  const compositor = createAvatarCompositor({
    loadPart: async (src: string) => ({ src }),
    createSurface: () => {
      surfaces += 1;
      return { drawImage: () => undefined, toResult: () => `surface-${surfaces}` };
    },
  });
  const look = { ...base, accessory: 'glasses' };
  assert.equal(await compositor.compose(look, 'typing'), await compositor.compose({ ...look }, 'typing'));
  assert.equal(surfaces, 1);
});
test('[UPM-HQ-04] fails closed on CRC mismatch, owner mismatch, contentKey mismatch, and oversized or corrupt packs', () => {
  const layer = composePixelAvatar({ body: 'skin-2', outfit: 'hoodie', hair: 'bob', accessory: 'glasses' }, 'charm_happy');
  const pack = buildPixelAvatarPack(layer, 'ws-1:a1');
  const valid = validatePixelAvatarPack(pack, { expectedOwnerId: 'ws-1:a1', expectedContentKey: pack.contentKey });
  assert.ok(valid.ok && valid.byteLength > 0 && valid.byteLength <= PIXEL_PACK_MAX_BYTES);
  assert.deepEqual(decodePixelAvatarPackToRgba(pack), layerToRgba(layer));
  const idleLook = { body: 'skin-2', outfit: 'hoodie', hair: 'bob', accessory: 'glasses' };
  const firstIdlePack = buildPixelAvatarPack(composePixelAvatar(idleLook, 'idle'), 'owner-a');
  const secondIdlePack = buildPixelAvatarPack(composePixelAvatar(idleLook, 'idle'), 'owner-a');
  const happyIdleLayer = composePixelAvatar(idleLook, 'idle', { face: 'happy' });
  const happyIdlePack = buildPixelAvatarPack(happyIdleLayer, 'owner-a');
  assert.equal(firstIdlePack.contentKey, secondIdlePack.contentKey);
  assert.notEqual(firstIdlePack.contentKey, happyIdlePack.contentKey);
  const chunks = chunkPixelAvatarPack(pack);
  assert.ok(chunks.length >= 1);
  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    const chunkBytes = Buffer.from(chunk.dataBase64, 'base64').length;
    assert.equal(chunk.index, i);
    assert.equal(chunk.total, chunks.length);
    assert.equal(chunk.contentKey, pack.contentKey);
    assert.ok(chunkBytes <= PIXEL_PACK_CHUNK_BYTES);
  }
  assert.deepEqual(JSON.parse(Buffer.concat(chunks.map((c) => Buffer.from(c.dataBase64, 'base64'))).toString('utf8')), pack);
  const cases: Array<[unknown, { expectedOwnerId?: string; expectedContentKey?: string } | undefined, string]> = [
    [{ ...pack, crc32: pack.crc32 ^ 1 }, undefined, 'CRC_MISMATCH'],
    [pack, { expectedOwnerId: 'owner-b' }, 'OWNER_MISMATCH'],
    [pack, { expectedContentKey: 'px1-0000000000000000' }, 'CONTENT_KEY_MISMATCH'],
    [{ ...pack, indicesBase64: 'A'.repeat(70_000) }, undefined, 'PACK_TOO_LARGE'],
    [{ ...pack, version: 99 }, undefined, 'UNSUPPORTED_VERSION'],
    [{ ...pack, width: 512 }, undefined, 'INVALID_DIMENSIONS'],
    [{ ...pack, alphaBase64: 'AA==' }, undefined, 'INVALID_ALPHA'],
    [null, undefined, 'PACK_NOT_OBJECT'],
    [
      {
        ...pack,
        paletteRgb565: [0],
        paletteHex: ['#FFFFFF'],
        indicesBase64: Buffer.alloc(PIXEL_W * PIXEL_H, 2).toString('base64'),
      },
      undefined,
      'INDEX_OUT_OF_RANGE',
    ],
  ];
  for (const [p, opts, reason] of cases) assert.deepEqual(validatePixelAvatarPack(p, opts), { ok: false, reason });
});
test('[UPM-HQ-04] pixelAvatarPackCache rejects owner mismatch and evicts corrupted entries', () => {
  clearPixelAvatarPackCache();
  const storage = makeMemoryStorage();
  const pack = buildPixelAvatarPack(composePixelAvatar(toPixelLook(null), 'laptop'), 'ws1:scout');
  assert.equal(writeCachedPixelAvatarPack({ ownerId: 'ws1:scout', lookKey: 'default', pose: 'laptop', pack, storage }).ok, true);
  assert.equal(writeCachedPixelAvatarPack({ ownerId: 'ws2:intruder', lookKey: 'default', pose: 'laptop', pack, storage }).ok, false);
  clearPixelAvatarPackCache(null);
  const cachedPack = readCachedPixelAvatarPack({
    ownerId: 'ws1:scout',
    lookKey: 'default',
    pose: 'laptop',
    storage,
  });
  assert.equal(cachedPack?.pack.contentKey, pack.contentKey);
  clearPixelAvatarPackCache(null);
  storage.setItem('hq_pxpack_v1:ws1:scout|laptop|default', JSON.stringify({ ...pack, crc32: 123 }));
  assert.equal(readCachedPixelAvatarPack({ ownerId: 'ws1:scout', lookKey: 'default', pose: 'laptop', storage }), null);
  assert.equal(storage.getItem('hq_pxpack_v1:ws1:scout|laptop|default'), null);
  clearPixelAvatarPackCache();
});
test('[UPM-HQ-02] connect snippets mask tokens in previews and keep bearer headers scoped per tool', () => {
  const token = `hqa_${'Z'.repeat(43)}`;
  const snippets = buildConnectSnippets({ origin: 'https://hq.ainvtry.com', mcpPath: '/api/hq/v1/mcp', serverName: 'mooncrew', token });
  for (const s of snippets) assert.ok(!s.preview.includes(token), s.tool);
  assert.equal(maskToken(token), 'hqa_••••••••');
  assert.equal(buildMcpUrl('https://hq.ainvtry.com/', '/api/hq/v1/mcp'), 'https://hq.ainvtry.com/api/hq/v1/mcp');
  const byTool = Object.fromEntries(snippets.map((s) => [s.tool, s]));
  assert.equal(
    byTool['claude-code'].value,
    `claude mcp add --transport http mooncrew https://hq.ainvtry.com/api/hq/v1/mcp --header "Authorization: Bearer ${token}"`
  );
  const desktop = JSON.parse(byTool['claude-desktop'].value);
  assert.deepEqual(desktop.mcpServers.mooncrew.args.slice(-2), ['--header', 'Authorization:${AUTH_HEADER}']);
  assert.equal(desktop.mcpServers.mooncrew.env.AUTH_HEADER, `Bearer ${token}`);
  assert.equal(JSON.parse(byTool.antigravity.value).mcpServers.mooncrew.serverUrl, 'https://hq.ainvtry.com/api/hq/v1/mcp');
  assert.deepEqual([byTool.chatgpt.action, byTool.chatgpt.value], ['unavailable', '']);
  const cursorUrl = new URL(byTool.cursor.value);
  assert.deepEqual([cursorUrl.protocol, cursorUrl.searchParams.get('name')], ['cursor:', 'mooncrew']);
  assert.deepEqual(JSON.parse(Buffer.from(String(cursorUrl.searchParams.get('config')), 'base64').toString('utf8')), {
    url: 'https://hq.ainvtry.com/api/hq/v1/mcp', headers: { Authorization: `Bearer ${token}` },
  });
});
test('[UPM-HQ-04] charm model isolates agents, enforces approval priority and cost thresholds, and maps decision errors', () => {
  const now = new Date('2026-12-11T10:00:00.000Z');
  const minAgo = (m: number) => new Date(now.getTime() - m * 60_000).toISOString();
  const audit = (actor: string, action: string, at: string): CharmAuditEntry => ({ id: `${actor}-${action}-${at}`, actor, action, at });
  const usage = (agentId: string, day: string, costUsd = 0, errors = 0): CharmUsageRow => ({ agentId, day, costUsd, errors });
  const approval = (
    agentId: string,
    id: string,
    status = 'pending',
    m = 1
  ): CharmApproval => ({ id, agentId, title: 'Send', detail: '', status, createdAt: minAgo(m) });
  const approvalMood = deriveCharmMood({
    agentId: 'a1',
    approvals: [approval('a1', 'p1')],
    usage: [],
    audit: [],
    reported: { status: 'working', note: null, updatedAt: minAgo(1) },
    now,
  });
  assert.equal(approvalMood.state, 'APPROVAL_REQUEST');
  const staleNoteMood = deriveCharmMood({
    agentId: 'a1',
    approvals: [],
    usage: [],
    audit: [],
    reported: { status: 'working', note: 'old', updatedAt: minAgo(31) },
    now,
  });
  assert.equal(staleNoteMood.statusNote, null);
  const isolatedMood = deriveCharmMood({
    agentId: 'a1',
    approvals: [approval('a2', 'p2')],
    usage: [usage('a2', '2026-12-11', 0, 3)],
    audit: [audit('a2', 'x', minAgo(1))],
    now,
  });
  assert.equal(isolatedMood.state, 'BREAK');
  const pendingMood = deriveCharmMood({
    agentId: 'a1',
    approvals: [approval('a1', 'old', 'pending', 30), approval('a1', 'new'), approval('a1', 'done', 'approved')],
    usage: [usage('a1', '2026-12-11', 0, 5)],
    audit: [],
    now,
  });
  assert.equal(pendingMood.pendingApproval?.id, 'new');
  const cost = (rows: CharmUsageRow[]) => deriveCharmMood({ agentId: 'a1', approvals: [], audit: [], usage: rows, now }).costSpike;
  assert.deepEqual([
    cost([usage('a1', '2026-12-09', 0.5), usage('a1', '2026-12-10', 0.5), usage('a1', '2026-12-11', 1.2)]),
    cost([usage('a1', '2026-12-10', 0.1), usage('a1', '2026-12-11', 0.9)]),
    cost([usage('a1', '2026-12-10', 1), usage('a1', '2026-12-11', 1.5)]),
    cost([usage('a1', '2026-12-11', 5)]),
    cost([usage('a1', '2026-12-10', 0.4), usage('a1', '2026-12-11', 0.6), usage('a1', '2026-12-11', 0.6)]),
  ], [true, false, false, false, true]);
  const activity = buildCharmActivity(
    [audit('a1', 'a', minAgo(5)), audit('u1', 'b', minAgo(2)), audit('a1', 'c', minAgo(60))],
    'a1',
    1
  );
  assert.deepEqual(activity.map((x) => x.action), ['a']);
  const ended = computeCharmProgress({
    agentId: 'a1',
    audit: [],
    usage: [],
    now,
    lifetime: { tasksTotal: 5, streakDays: 7, lastActiveDay: '2026-12-08' },
  });
  const caught = computeCharmProgress({
    agentId: 'a1',
    audit: [
      audit('a1', 'approval.request', minAgo(1)),
      audit('a1', 'approval.request', minAgo(2)),
      audit('a2', 'approval.request', minAgo(1)),
    ],
    usage: [],
    now,
    lifetime: { tasksTotal: 1, streakDays: 0, lastActiveDay: null },
  });
  assert.deepEqual([ended.tasks, ended.streakDays, caught.tasks], [5, 0, 2]);
  const pendingCount = countPendingApprovals(
    [approval('a1', '1'), approval('a1', '2'), approval('a1', '3', 'approved'), approval('a2', '4')],
    'a1'
  );
  assert.equal(pendingCount, 2);
  clearPixelAvatarPackCache();
  const okPack = buildCharmPackSummary({
    appearance: { body: 'skin-2', outfit: 'blazer', hair: 'bob', accessory: 'glasses' },
    pose: 'laptop',
    ownerId: 'ws_demo:claire',
  });
  const badPack = buildCharmPackSummary({ appearance: null, pose: 'idle', ownerId: '   ' });
  assert.ok(
    okPack.ok
      && okPack.byteLength > 0
      && okPack.byteLength <= PIXEL_PACK_MAX_BYTES
      && /^px1-[0-9a-f]{16}$/.test(okPack.contentKey ?? '')
  );
  assert.deepEqual([badPack.ok, badPack.byteLength, badPack.contentKey], [false, 0, null]);
  clearPixelAvatarPackCache();
  assert.deepEqual([
    charmDecisionError(new Error('HQ_DECISION_403')),
    charmDecisionError(new Error('HQ_DECISION_409')),
    charmDecisionError(new Error('HQ_DECISION_500')),
    charmDecisionError(new TypeError('Failed to fetch')),
    charmDecisionError('nope'),
  ], ['role', 'already-decided', 'other', 'other', 'other']);
});
test('[UPM-HQ-05] published legal docs parse without raw placeholders or markdown link leaks', () => {
  assert.equal(fillLegalText('Effective: {{시행일}} by **{{운영자}}**', 'ko'), 'Effective: (확정 전) by (확정 전)');
  assert.equal(fillLegalText('Operator: {{OPERATOR}} `code`', 'en'), 'Operator: (to be confirmed) code');
  for (const name of ['PRIVACY_POLICY.ko', 'PRIVACY_POLICY.en', 'TERMS_OF_SERVICE.ko', 'TERMS_OF_SERVICE.en']) {
    const lang = name.endsWith('.ko') ? 'ko' : 'en';
    const blocks = parseLegalMarkdown(readFileSync(new URL(`../../docs/legal/hq/${name}.md`, import.meta.url), 'utf8'), lang);
    assert.equal(blocks[0].kind, 'h1', name);
    assert.match(JSON.stringify(blocks), /Mooncrew/, name);
    assert.doesNotMatch(JSON.stringify(blocks), /\{\{|\]\(/, name);
  }
});
test('[UPM-HQ-04][UPM-HQ-05] resolveHqView keeps charm behind VITE_HQ_CHARM=1', () => {
  for (const [search, flag, want] of [
    ['?view=charm', undefined, 'connect'], ['?view=charm', '0', 'connect'], ['?view=charm', 'true', 'connect'],
    ['?view=charm', '1', 'charm'], ['', '1', 'connect'], ['?view=office', '1', 'connect'],
    ['?view=demo', undefined, 'demo'], ['?view=privacy', undefined, 'privacy'], ['?view=terms', '', 'terms'],
  ] as const) {
    assert.equal(resolveHqView(search, flag), want);
  }
});
