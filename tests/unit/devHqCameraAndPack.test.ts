import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, test } from 'node:test';
import * as saas from '../../server/officePlatformSaasHelpers.js';
import { CREW_SPRITE_KEYS } from '../../src/dev-hq/exec-slice/execCrewSprites.ts';
import { EXEC_SUITE_H, EXEC_SUITE_W } from '../../src/dev-hq/exec-slice/execSuiteSceneData.ts';
import { mooncrewCharacterError, saveMooncrewCharacter } from '../../src/dev-hq/exec-slice/mooncrewCharacterApi.ts';
import * as mc from '../../src/dev-hq/exec-slice/mooncrewOfficeBridge.ts';
import * as cam from '../../src/dev-hq/exec-slice/stageCameraMath.ts';
import { createDefaultInvtryOfficePack } from '../../src/office-platform/defaultInvtryPack.ts';
import { validateOfficePackManifest } from '../../src/office-platform/officePackSchema.ts';

const NOW = new Date('2026-12-12T10:00:00.000Z');
const AT = '2026-12-12T09:55:00.000Z';
const base = createDefaultInvtryOfficePack();
const mcAgent = (id: string, status?: 'working' | 'break' | 'blocked', note: string | null = null, updatedAt = AT): mc.MooncrewOfficeAgent =>
  ({ id, displayName: `Agent ${id}`, toolKind: 'claude-code', reportedStatus: status ? { status, note, updatedAt } : null });
describe('stageCameraMath bounds & recovery', () => {
  it('zero, negative and NaN viewports never produce NaN or Infinity', () => {
    for (const [w, h] of [[0, 0], [-10, NaN], [NaN, NaN], [Infinity, 400]]) {
      const r = cam.computeResponsiveStageRect(w, h, EXEC_SUITE_W, EXEC_SUITE_H, cam.createDefaultStageCamera());
      assert.ok(Number.isFinite(cam.computeBaseStageScale(w, h, EXEC_SUITE_W, EXEC_SUITE_H)));
      assert.ok([r.ox, r.oy, r.drawW, r.drawH, r.scale].every(Number.isFinite));
    }
  });
  it('clampStageCamera recovers NaN focus to the default center', () => {
    const def = cam.createDefaultStageCamera();
    assert.deepEqual(cam.clampStageCamera({ zoom: NaN, focusU: NaN, focusV: NaN }, 390, 726, EXEC_SUITE_W, EXEC_SUITE_H), def);
    assert.equal(cam.clampStageZoom(99), cam.MAX_STAGE_ZOOM);
    assert.equal(cam.clampStageZoom(0.1), cam.MIN_STAGE_ZOOM);
    assert.equal(cam.computeIdealOverviewZoom(412, 650, EXEC_SUITE_W, EXEC_SUITE_H), 1.54);
    assert.equal(cam.computeIdealOverviewZoom(1440, 820, EXEC_SUITE_W, EXEC_SUITE_H), 1);
    assert.ok(cam.applyPanDelta({ ...def, zoom: 2.5 }, 393, 670, EXEC_SUITE_W, EXEC_SUITE_H, 4000, 0).focusU < 0.35);
    assert.ok(cam.applyPanDelta({ ...def, zoom: 2.5 }, 393, 670, EXEC_SUITE_W, EXEC_SUITE_H, -4000, 0).focusU > 0.65);
  });
});
test('OfficePackSchema bounds & shipped packs', () => {
  assert.equal(validateOfficePackManifest(base).valid, true);
  for (const file of ['invtry-exec-pack.json', 'acme-ai-studio-pack.json']) assert.equal(validateOfficePackManifest(JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../../public/office-packs', file), 'utf8'))).valid, true, file);
  const bad = { schemaVersion: '2.0', packId: '', tenant: { tenantId: '', brandName: '' }, rooms: [], agents: [{ id: 'a', name: 'A', seatUV: { u: 1.5, v: 0.5 }, standUV: { u: 0.2, v: 0.2 }, visitUV: { u: 0.2, v: 0.2 } }] };
  const badRes = validateOfficePackManifest(bad);
  assert.equal(badRes.valid, false);
  assert.ok(badRes.errors.length >= 4);
  assert.equal(validateOfficePackManifest({ ...base, agents: [] }).valid, false);
  const slot = (i: number) => ({ ...base.agents[i % 3], id: `s-${i}`, deskId: i < 3 ? base.agents[i].deskId : 'none', slotType: i < 3 ? 'exec-desk' as const : 'boardroom-seat' as const });
  assert.equal(validateOfficePackManifest({ ...base, agents: Array.from({ length: 6 }, (_, i) => slot(i)) }).valid, true);
  assert.ok(validateOfficePackManifest({ ...base, agents: Array.from({ length: 7 }, (_, i) => slot(i)) }).errors.some((e) => e.includes('6')));
});
test('mooncrew bridge baseline & approval rules', () => {
  assert.equal(mc.isMooncrewOfficeSource('?source=mooncrew'), true);
  assert.equal(mc.isMooncrewOfficeSource('?tenant=acme'), false);
  assert.equal(mc.isMooncrewOfficeSource(''), false);
  const baseBefore = JSON.stringify(base);
  const pack = mc.buildMooncrewOfficePack(base, { workspaceId: 'w', agents: Array.from({ length: 8 }, (_, i) => mcAgent(String(i))) }, NOW);
  assert.equal(pack.agents.length, mc.MOONCREW_MAX_SEATS);
  assert.equal(pack.tenant.tenantId, 'mooncrew');
  assert.equal(pack.tenant.githubRepo, undefined);
  assert.equal(pack.tenant.probeUrl, undefined);
  assert.equal(pack.agents.slice(3).every((a) => a.slotType === 'boardroom-seat' && a.deskId === 'none'), true);
  assert.equal(validateOfficePackManifest(pack).valid, true);
  assert.equal(JSON.stringify(base), baseBefore);
  assert.equal(mc.mooncrewStatusKo(mcAgent('a', 'blocked', 'CI 실패'), NOW), '막힘 · CI 실패');
  assert.equal(mc.mooncrewStatusKo(mcAgent('a', 'working', null, '2026-12-12T08:00:00.000Z'), NOW), '연결 안 됨');
  assert.equal(mc.mooncrewStatusKo(mcAgent('a'), NOW), '연결 안 됨');
  const agents = [mcAgent('a', 'working', 'PR'), mcAgent('b', 'break'), mcAgent('c')];
  const s1 = { agents, approvals: [{ id: 'p1', agentId: 'a', title: '배포 승인', status: 'pending' }] };
  assert.deepEqual(mc.mooncrewBridgeEvents(null, s1, NOW).map((e) => e.action), ['WORKING', 'BREAK']);
  assert.deepEqual(mc.mooncrewBridgeEvents({ agents, approvals: [] }, s1, NOW).map((e) => e.action), ['APPROVAL_REQUEST']);
  assert.deepEqual(mc.mooncrewBridgeEvents(s1, s1, NOW), []);
  assert.deepEqual(mc.mooncrewStatusChips(s1, NOW)['mc-a'], { tone: 'approval', text: '승인 요청 1건' });
  const auto = mc.assignCrewSpriteKeys(['a1', 'a2']);
  const picked = mc.assignCrewSpriteKeys([{ id: 'a1', character: auto[1] }, { id: 'a2', character: null }, { id: 'a3', character: 'forge' }]);
  assert.ok(picked[0] === auto[1] && picked[1] !== auto[1] && CREW_SPRITE_KEYS.includes(picked[2]));
  for (const [raw, want] of [
    [JSON.stringify({ kind: 'event', event: { type: 'agent.status' } }), true],
    [JSON.stringify({ kind: 'event', event: { type: 'usage.updated' } }), false],
    [JSON.stringify({ kind: 'pong' }), false],
    ['not json', false],
    [new ArrayBuffer(4), false],
  ] as const) {
    assert.equal(mc.isMooncrewRefreshMessage(raw), want);
  }
});
test('mooncrew character save encodes ids, sends CSRF header, and maps errors', async () => {
  assert.equal(mooncrewCharacterError(new Error('HQ_CHARACTER_403')), 'role');
  assert.equal(mooncrewCharacterError(new Error('HQ_CHARACTER_400')), 'invalid');
  assert.equal(mooncrewCharacterError(new Error('HQ_CHARACTER_500')), 'other');
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fake: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    return new Response('{}', { status: 200 });
  };
  await saveMooncrewCharacter('w 1', 'ag/1', null, fake);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/api/hq/v1/workspaces/w%201/agents/ag%2F1/character');
  assert.equal(calls[0].init?.method, 'PUT');
  assert.equal(new Headers(calls[0].init?.headers).get('x-hq-request'), '1');
  assert.equal(calls[0].init?.body, JSON.stringify({ character: null }));
});
describe('SaaS onboarding & stage 3 security', () => {
  it('Stage 1: buildOnboardingKit generates MCP JSON, curl, webhook, and public share snippets without leaking secrets', () => {
    const kit = saas.buildOnboardingKit({ tenantId: 'demo-studio', brandName: 'Demo Studio', githubRepo: 'demo/app', origin: 'https://ainvtry.com/' });
    assert.equal(kit.ok, true);
    assert.equal(kit.tenantId, 'demo-studio');
    assert.match(kit.mcpJson, /https:\/\/ainvtry\.com\/api\/office-platform\/v1\/tenants\/demo-studio\/mcp/);
    assert.match(kit.mcpJson, /<OFFICE_PLATFORM_API_KEY>/);
    assert.match(kit.curlHeartbeat, /\/tenants\/demo-studio\/events/);
    assert.match(kit.curlHeartbeat, /\$OFFICE_PLATFORM_API_KEY/);
    assert.equal(kit.githubWebhook.url, 'https://ainvtry.com/api/office-platform/v1/tenants/demo-studio/adapters/github');
    assert.match(kit.shareLinks.readmeMarkdown, /badge\.svg/);
    assert.match(kit.shareLinks.publicUrl, /view=public/);
    assert.match(kit.shareLinks.iframeEmbed, /<iframe src="https:\/\/ainvtry\.com\/dev-slice\/\?tenant=demo-studio&view=public"/);
  });
  it('Stage 3 Privacy Security: buildPublicStatusPayload strips all private PR titles, URLs, approvals, commands, and tokens', () => {
    const secret = 'SECRET-MERGE-KEY-9981';
    const payload = saas.buildPublicStatusPayload({
      tenantId: 'secure-co', brandName: 'SecureCo', pack: { agents: [{ id: 'exec-ceo' }, { id: 'exec-cto' }, { id: 'exec-aro' }] },
      store: {
        events: [{ id: 'e1', agentId: 'exec-cto', action: 'APPROVAL_REQUEST', title: secret, summary: 'sk-live-secret', externalUrl: 'https://github.com/priv/repo/pull/42', createdAtIso: new Date().toISOString() }],
        approvals: [{ id: 'a1', title: secret, callbackUrl: 'https://internal.example/hook' }], commands: [{ id: 'c1', note: 'Deploy secret key' }],
        integrations: { github: { status: 'ok', summary: secret }, cloudflare: { status: 'active' } }, subscribers: new Set([{}]),
      },
    });
    const raw = JSON.stringify(payload);
    assert.equal(payload.ok, true);
    assert.equal(payload.privacyMasked, true);
    assert.equal(payload.activityCategory, 'Reviewing');
    assert.equal(payload.healthyConnectors, 2);
    for (const leak of [secret, 'github.com/priv', 'internal.example', 'sk-live-secret', 'Deploy secret key']) assert.equal(raw.includes(leak), false, leak);
  });
  it('Stage 3 XSS Security: renderPublicStatusBadgeSvg strictly XML-escapes untrusted brand and category text', () => {
    assert.equal(saas.escapeXml('<script>"&\'</script>'), '&lt;script&gt;&quot;&amp;&#39;&lt;/script&gt;');
    const svg = saas.renderPublicStatusBadgeSvg({ brandName: '<img src=x onerror=alert(1)>', status: 'live', activeAgents: 2, totalAgents: 3, activityCategory: 'Build & "Test"' });
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    assert.ok(!svg.includes('<img') && !svg.includes('onerror=alert(1)>') && svg.includes('&lt;img src=x onerror=alert(1)&gt;') && svg.includes('Build &amp; &quot;Test&quot;'));
  });
});
