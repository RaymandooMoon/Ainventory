/**
 * Builds the one-copy connection snippet for each AI tool on /connect.
 * Pure function: no DOM, no network. The token is only ever placed in the
 * returned strings; callers must not log them.
 */
export type ConnectToolId = 'claude-desktop' | 'claude-code' | 'cursor' | 'chatgpt' | 'antigravity';
export type ConnectActionKind = 'copy' | 'open' | 'unavailable';

export interface ConnectSnippet {
  tool: ConnectToolId;
  action: ConnectActionKind;
  /** What the button copies (copy) or opens (open). Empty for unavailable. */
  value: string;
  /** Short preview safe to show on screen (token masked). */
  preview: string;
}

export interface ConnectSnippetInput {
  origin: string;
  mcpPath: string;
  serverName: string;
  token: string;
}

export const CONNECT_TOOL_ORDER: readonly ConnectToolId[] = Object.freeze([
  'claude-desktop',
  'claude-code',
  'cursor',
  'chatgpt',
  'antigravity',
]);

export function maskToken(token: string): string {
  return token.length > 8 ? `${token.slice(0, 4)}${'•'.repeat(8)}` : '••••••••';
}

function base64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function buildMcpUrl(origin: string, mcpPath: string): string {
  return new URL(mcpPath, origin).toString();
}

function headerEntry(token: string) {
  return { Authorization: `Bearer ${token}` };
}

export function buildConnectSnippets(input: ConnectSnippetInput): readonly ConnectSnippet[] {
  const url = buildMcpUrl(input.origin, input.mcpPath);
  const name = input.serverName;
  const masked = maskToken(input.token);
  // mcp-remote bridges Claude Desktop (stdio) to the HTTP endpoint. The header value goes through
  // env because Claude Desktop on Windows does not escape spaces inside args (mcp-remote README).
  const desktopJson = (token: string) =>
    JSON.stringify(
      {
        mcpServers: {
          [name]: {
            command: 'npx',
            args: ['-y', 'mcp-remote', url, '--header', 'Authorization:${AUTH_HEADER}'],
            env: { AUTH_HEADER: `Bearer ${token}` },
          },
        },
      },
      null,
      2
    );
  const cursorConfig = JSON.stringify({ url, headers: headerEntry(input.token) });
  const antigravityJson = (token: string) => JSON.stringify({ mcpServers: { [name]: { serverUrl: url, headers: headerEntry(token) } } }, null, 2);
  const cliCommand = (token: string) => `claude mcp add --transport http ${name} ${url} --header "Authorization: Bearer ${token}"`;
  return [
    { tool: 'claude-desktop', action: 'copy', value: desktopJson(input.token), preview: 'claude_desktop_config.json' },
    { tool: 'claude-code', action: 'copy', value: cliCommand(input.token), preview: cliCommand(masked) },
    {
      tool: 'cursor',
      action: 'open',
      value: `cursor://anysphere.cursor-deeplink/mcp/install?name=${encodeURIComponent(name)}&config=${encodeURIComponent(base64Utf8(cursorConfig))}`,
      preview: 'Cursor → MCP',
    },
    // ChatGPT needs OAuth on our side, and custom servers are open to Business, Enterprise and Edu plans
    // (help.openai.com article 12584461, read 2026-12-27).
    { tool: 'chatgpt', action: 'unavailable', value: '', preview: url },
    { tool: 'antigravity', action: 'copy', value: antigravityJson(input.token), preview: 'mcp_config.json' },
  ];
}
