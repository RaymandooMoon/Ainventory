// [UPM-HQ-02] /connect one-click snippets: every tool is well-formed and points at the one MCP endpoint the server serves
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONNECT_TOOL_ORDER, buildConnectSnippets, buildMcpUrl } from '../../src/hq/connect/connectSnippets.ts';
import type { ConnectSnippet, ConnectToolId } from '../../src/hq/connect/connectSnippets.ts';
import { HQ_CLIENT_BRAND } from '../../src/hq/hqBrand.ts';
import { HQ_BRAND } from '../../server/hq/hqConfig.js';
import { HQ_MCP_PROTOCOL_VERSION, negotiateHqMcpProtocolVersion } from '../../server/hq/hqMcp.js';

const TOKEN = `hqa_${'Q'.repeat(43)}`;
const ORIGIN = 'https://hq.ainvtry.com';
// What POST /workspaces/:id/agents/:agentId/token returns (server/hq/hqConnectRoutes.js).
const SERVER_MCP_PATH = `${HQ_BRAND.apiBase}/mcp`;
const EXPECTED_URL = 'https://hq.ainvtry.com/api/hq/v1/mcp';

/** Splits a POSIX shell command, honoring double quotes (enough for the Claude Code snippet). */
function shellWords(cmd: string): string[] {
  return (cmd.match(/"[^"]*"|\S+/g) || []).map((w) => (w.startsWith('"') ? w.slice(1, -1) : w));
}

/** Endpoint URL + Authorization header value each tool would actually use. */
function resolveClientRequest(s: ConnectSnippet): { url: string; authorization: string; transport: string } {
  switch (s.tool) {
    case 'claude-desktop': {
      const server = JSON.parse(s.value).mcpServers[HQ_BRAND.mcpServerName];
      assert.equal(server.command, 'npx');
      const [yes, pkg, url, flag, header] = server.args;
      assert.deepEqual([yes, pkg, flag], ['-y', 'mcp-remote', '--header']);
      for (const arg of server.args) assert.ok(!/\s/.test(arg), `no spaces in args (Windows quoting): ${arg}`);
      const authorization = String(header).replace('Authorization:', '').replace('${AUTH_HEADER}', server.env.AUTH_HEADER);
      return { url, authorization, transport: 'http' };
    }
    case 'claude-code': {
      const words = shellWords(s.value);
      assert.deepEqual(words.slice(0, 5), ['claude', 'mcp', 'add', '--transport', 'http']);
      assert.match(words[5], /^[a-zA-Z0-9_-]+$/, 'server name is a valid Claude Code MCP name');
      assert.equal(words[7], '--header');
      assert.equal(words.length, 9, 'no stray arguments');
      return { url: words[6], authorization: words[8].replace(/^Authorization:\s*/, ''), transport: words[4] };
    }
    case 'cursor': {
      const deeplink = new URL(s.value);
      assert.equal(`${deeplink.protocol}//${deeplink.host}${deeplink.pathname}`, 'cursor://anysphere.cursor-deeplink/mcp/install');
      assert.equal(deeplink.searchParams.get('name'), HQ_BRAND.mcpServerName);
      const b64 = String(deeplink.searchParams.get('config'));
      assert.match(b64, /^[A-Za-z0-9+/]+={0,2}$/, 'standard base64');
      const config = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
      assert.deepEqual(Object.keys(config).sort(), ['headers', 'url'], 'remote (url) config, not a local command');
      return { url: config.url, authorization: config.headers.Authorization, transport: 'http' };
    }
    case 'antigravity': {
      const server = JSON.parse(s.value).mcpServers[HQ_BRAND.mcpServerName];
      assert.deepEqual(Object.keys(server).sort(), ['headers', 'serverUrl']);
      return { url: server.serverUrl, authorization: server.headers.Authorization, transport: 'http' };
    }
    default:
      throw new Error(`no resolver for ${s.tool}`);
  }
}

const snippets = () => buildConnectSnippets({ origin: ORIGIN, mcpPath: SERVER_MCP_PATH, serverName: HQ_CLIENT_BRAND.mcpServerName, token: TOKEN });

test('[UPM-HQ-02] client brand matches the server brand the MCP route and token response use', () => {
  assert.equal(HQ_CLIENT_BRAND.apiBase, HQ_BRAND.apiBase);
  assert.equal(HQ_CLIENT_BRAND.mcpServerName, HQ_BRAND.mcpServerName);
  assert.equal(HQ_CLIENT_BRAND.productName, HQ_BRAND.productName);
  assert.equal(buildMcpUrl(ORIGIN, SERVER_MCP_PATH), EXPECTED_URL);
});

test('[UPM-HQ-02] every available tool is well-formed and targets the same HTTPS endpoint, bearer key and HTTP transport', () => {
  const seen = new Set<ConnectToolId>();
  for (const s of snippets()) {
    seen.add(s.tool);
    if (s.action === 'unavailable') {
      assert.equal(s.value, '', `${s.tool} must not hand out a half-working config`);
      continue;
    }
    const req = resolveClientRequest(s);
    const url = new URL(req.url);
    assert.equal(url.protocol, 'https:', s.tool);
    assert.equal(url.toString(), EXPECTED_URL, s.tool);
    assert.equal(url.search, '', `${s.tool}: no token or query in the URL`);
    assert.equal(req.authorization, `Bearer ${TOKEN}`, s.tool);
    assert.equal(req.transport, 'http', `${s.tool}: Streamable HTTP, not SSE`);
    assert.ok(!s.preview.includes(TOKEN), `${s.tool}: preview masks the token`);
  }
  assert.deepEqual([...seen], [...CONNECT_TOOL_ORDER]);
});

test('[UPM-HQ-02] ChatGPT stays "soon" until the OAuth endpoint ships, but previews the real endpoint', () => {
  const chatgpt = snippets().find((s) => s.tool === 'chatgpt');
  assert.equal(chatgpt?.action, 'unavailable');
  assert.equal(chatgpt?.preview, EXPECTED_URL);
});

test('[UPM-HQ-02] server negotiates the MCP protocol version instead of forcing one', () => {
  assert.equal(negotiateHqMcpProtocolVersion('2025-06-18'), '2025-06-18');
  assert.equal(negotiateHqMcpProtocolVersion('2025-03-26'), '2025-03-26');
  assert.equal(negotiateHqMcpProtocolVersion('2099-01-01'), HQ_MCP_PROTOCOL_VERSION);
  assert.equal(negotiateHqMcpProtocolVersion(undefined), HQ_MCP_PROTOCOL_VERSION);
});
