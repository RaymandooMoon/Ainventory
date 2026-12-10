import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildOnboardingKit,
  buildPublicStatusPayload,
  escapeXml,
  parseServerSlashDirective,
  renderPublicStatusBadgeSvg,
} from '../../server/officePlatformSaasHelpers.js';
import { parseExecSlashCommand } from '../../src/dev-hq/exec-slice/slashCommandParser.ts';
import { getOfficeSkin, OFFICE_SKINS } from '../../src/dev-hq/exec-slice/officeSkins.ts';

test('Stage 1: buildOnboardingKit generates MCP JSON, 1-line curl, webhook, and public share snippets without leaking secrets', () => {
  const kit = buildOnboardingKit({
    tenantId: 'demo-studio',
    brandName: 'Demo Studio',
    githubRepo: 'demo/app',
    origin: 'https://ainvtry.com/',
  });

  assert.equal(kit.ok, true);
  assert.equal(kit.tenantId, 'demo-studio');
  assert.match(kit.mcpJson, /https:\/\/ainvtry\.com\/api\/office-platform\/v1\/tenants\/demo-studio\/mcp/);
  assert.match(kit.mcpJson, /<OFFICE_PLATFORM_API_KEY>/);
  assert.match(kit.curlHeartbeat, /\/tenants\/demo-studio\/events/);
  assert.equal(kit.githubWebhook.url, 'https://ainvtry.com/api/office-platform/v1/tenants/demo-studio/adapters/github');
  assert.match(kit.shareLinks.readmeMarkdown, /badge\.svg/);
  assert.match(kit.shareLinks.publicUrl, /view=public/);
  assert.match(kit.shareLinks.iframeEmbed, /<iframe src="https:\/\/ainvtry\.com\/dev-slice\/\?tenant=demo-studio&view=public"/);
});

test('Stage 2: frontend & server slash command parsers decompose /goal into CEO -> CTO -> ARO steps', () => {
  const clientGoal = parseExecSlashCommand('/goal SaaS 30초 온보딩 런칭');
  assert.equal(clientGoal.kind, 'goal');
  assert.equal(clientGoal.targetAgentId, 'exec-ceo');
  assert.equal(clientGoal.steps.length, 3);
  assert.deepEqual(
    clientGoal.steps.map((s) => s.agentId),
    ['exec-ceo', 'exec-cto', 'exec-aro']
  );

  const serverGoal = parseServerSlashDirective('/goal 결제 시스템 전환');
  assert.equal(serverGoal.commandKind, 'goal');
  assert.equal(serverGoal.primaryAgentId, 'exec-ceo');
  assert.equal(serverGoal.decomposedPlan?.length, 3);

  const clientDeploy = parseExecSlashCommand('/deploy v2.4 프로덕션');
  assert.equal(clientDeploy.kind, 'deploy');
  assert.equal(clientDeploy.targetAgentId, 'exec-cto');
  assert.equal(clientDeploy.steps.length, 2);

  const plainDirective = parseExecSlashCommand('현재 PR 상태 알려줘', 'exec-aro');
  assert.equal(plainDirective.kind, 'directive');
  assert.equal(plainDirective.targetAgentId, 'exec-aro');
});

test('Stage 3 Privacy Security: buildPublicStatusPayload strips all private PR titles, URLs, approvals, commands, and tokens', () => {
  const secretPrTitle = 'SECRET-MERGE-KEY-9981 Fix billing webhook secret';
  const secretUrl = 'https://github.com/private-org/secret-repo/pull/42';
  const payload = buildPublicStatusPayload({
    tenantId: 'secure-co',
    brandName: 'SecureCo',
    pack: { agents: [{ id: 'exec-ceo' }, { id: 'exec-cto' }, { id: 'exec-aro' }] },
    store: {
      events: [
        {
          id: 'evt_1',
          agentId: 'exec-cto',
          action: 'APPROVAL_REQUEST',
          sourceApp: 'github',
          title: secretPrTitle,
          summary: 'Contains internal token sk-live-secret',
          externalUrl: secretUrl,
          createdAtIso: new Date().toISOString(),
        },
      ],
      approvals: [{ id: 'apr_1', title: secretPrTitle, callbackUrl: 'https://internal.example/hook' }],
      commands: [{ id: 'cmd_1', note: 'Deploy secret key now' }],
      integrations: {
        github: { status: 'ok', summary: secretPrTitle },
        cloudflare: { status: 'active', summary: 'edge ok' },
      },
      subscribers: new Set([{}]),
    },
  });

  const serialized = JSON.stringify(payload);
  assert.equal(payload.ok, true);
  assert.equal(payload.privacyMasked, true);
  assert.equal(payload.activityCategory, 'Reviewing');
  assert.equal(payload.healthyConnectors, 2);
  assert.equal(serialized.includes(secretPrTitle), false);
  assert.equal(serialized.includes(secretUrl), false);
  assert.equal(serialized.includes('sk-live-secret'), false);
  assert.equal(serialized.includes('Deploy secret key'), false);
});

test('Stage 3 XSS Security: renderPublicStatusBadgeSvg strictly XML-escapes untrusted brand and category text', () => {
  assert.equal(escapeXml('<script>"&\'</script>'), '&lt;script&gt;&quot;&amp;&#39;&lt;/script&gt;');
  const svg = renderPublicStatusBadgeSvg({
    brandName: '<img src=x onerror=alert(1)>',
    status: 'live',
    activeAgents: 2,
    totalAgents: 3,
    activityCategory: 'Build & "Test"',
  });

  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.equal(svg.includes('<img'), false);
  assert.equal(svg.includes('onerror=alert(1)>'), false);
  assert.match(svg, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(svg, /Build &amp; &quot;Test&quot;/);
});

test('Stage 3 Skins: getOfficeSkin returns curated themes and falls back safely to apple-mono', () => {
  assert.equal(OFFICE_SKINS.length, 4);
  assert.equal(getOfficeSkin('midnight-cyan').id, 'midnight-cyan');
  assert.equal(getOfficeSkin('unknown-skin').id, 'apple-mono');
});
