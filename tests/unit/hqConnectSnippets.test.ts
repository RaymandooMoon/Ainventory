// [UPM-HQ-02] /connect snippets per AI tool and KR/EN copy parity
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONNECT_TOOL_ORDER, buildConnectSnippets, buildMcpUrl, maskToken } from '../../src/hq/connect/connectSnippets.ts';
import { HQ_COPY, HQ_TOOL_COPY, resolveHqLang } from '../../src/hq/hqCopy.ts';

const TOKEN = `hqa_${'Z'.repeat(43)}`;
const input = { origin: 'https://hq.ainvtry.com', mcpPath: '/api/hq/v1/mcp', serverName: 'mooncrew', token: TOKEN };

test('[UPM-HQ-02] every tool gets one snippet in display order; previews never show the full token', () => {
  const snippets = buildConnectSnippets(input);
  assert.deepEqual(snippets.map((s) => s.tool), [...CONNECT_TOOL_ORDER]);
  for (const s of snippets) assert.ok(!s.preview.includes(TOKEN), s.tool);
  assert.equal(maskToken(TOKEN), 'hqa_••••••••');
  assert.equal(buildMcpUrl('https://hq.ainvtry.com/', '/api/hq/v1/mcp'), 'https://hq.ainvtry.com/api/hq/v1/mcp');
});

test('[UPM-HQ-02] Claude Code command, desktop and Antigravity JSON carry the bearer header for the MCP URL', () => {
  const byTool = Object.fromEntries(buildConnectSnippets(input).map((s) => [s.tool, s]));
  assert.equal(byTool['claude-code'].value, `claude mcp add --transport http mooncrew https://hq.ainvtry.com/api/hq/v1/mcp --header "Authorization: Bearer ${TOKEN}"`);
  const desktop = JSON.parse(byTool['claude-desktop'].value);
  assert.deepEqual(desktop.mcpServers['mooncrew'].args.slice(-2), ['--header', 'Authorization:${AUTH_HEADER}']);
  assert.equal(desktop.mcpServers['mooncrew'].env.AUTH_HEADER, `Bearer ${TOKEN}`);
  const ag = JSON.parse(byTool.antigravity.value);
  assert.equal(ag.mcpServers['mooncrew'].serverUrl, 'https://hq.ainvtry.com/api/hq/v1/mcp');
  assert.equal(byTool.chatgpt.action, 'unavailable');
});

test('[UPM-HQ-02] Cursor deeplink encodes a base64 config with url and header', () => {
  const cursor = buildConnectSnippets(input).find((s) => s.tool === 'cursor');
  const url = new URL(String(cursor?.value));
  assert.equal(url.protocol, 'cursor:');
  assert.equal(url.searchParams.get('name'), 'mooncrew');
  const config = JSON.parse(Buffer.from(String(url.searchParams.get('config')), 'base64').toString('utf8'));
  assert.deepEqual(config, { url: 'https://hq.ainvtry.com/api/hq/v1/mcp', headers: { Authorization: `Bearer ${TOKEN}` } });
});

test('[UPM-HQ-02] KR/EN copy keys match and English is the default', () => {
  assert.deepEqual(Object.keys(HQ_COPY.ko).sort(), Object.keys(HQ_COPY.en).sort());
  for (const tool of CONNECT_TOOL_ORDER) {
    assert.ok(HQ_TOOL_COPY.en[tool].button && HQ_TOOL_COPY.ko[tool].button, tool);
  }
  assert.equal(resolveHqLang('fr-FR'), 'en');
  assert.equal(resolveHqLang('ko-KR'), 'ko');
  assert.equal(resolveHqLang('ko-KR', 'en'), 'en');
});
