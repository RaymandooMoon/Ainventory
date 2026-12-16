/** Model Context Protocol tool catalog served by `POST /tenants/:tenantId/mcp` (`tools/list`). */

export const MCP_TOOLS = [
  {
    name: 'office_report_work',
    description: 'Report active work in an external project; turns on agent desk screens/dual-monitor and updates live office status.',
    inputSchema: {
      type: 'object',
      required: ['agentId', 'title'],
      properties: {
        agentId: { type: 'string', description: 'Target AI employee id (e.g., exec-ceo, exec-aro, exec-cto)' },
        sourceApp: { type: 'string', description: 'External app source (github, antigravity, stitch, gemini-browser, cloudflare, gcp)' },
        title: { type: 'string', description: 'Short status headline displayed in speech bubble and inspector' },
        externalUrl: { type: 'string', description: 'Optional deep link to external PR, ticket, or dashboard' },
        workIntensity: { type: 'number', minimum: 0, maximum: 100 },
        deskProps: {
          type: 'object',
          description: 'Optional live modular desk objects to place/remove (coffee, notebook, tablet, documents, headphones)',
          properties: {
            coffee: { type: 'boolean' },
            notebook: { type: 'boolean' },
            tablet: { type: 'boolean' },
            documents: { type: 'boolean' },
            headphones: { type: 'boolean' },
          },
        },
      },
    },
  },
  {
    name: 'office_attend_meeting',
    description: 'Agent picks up their personal laptop (emptying desk mat) and walks out through the automatic sliding glass door into the Grand Boardroom.',
    inputSchema: {
      type: 'object',
      required: ['agentId', 'title'],
      properties: {
        agentId: { type: 'string' },
        title: { type: 'string' },
      },
    },
  },
  {
    name: 'office_take_break',
    description: 'Agent walks hands-free to the espresso bar, brews coffee, and brings a steaming mug back to their desk.',
    inputSchema: {
      type: 'object',
      required: ['agentId'],
      properties: {
        agentId: { type: 'string' },
        note: { type: 'string' },
      },
    },
  },
  {
    name: 'office_control_environment',
    description: 'Autonomously open/close window curtains or adjust office architectural lighting.',
    inputSchema: {
      type: 'object',
      required: ['agentId'],
      properties: {
        agentId: { type: 'string' },
        curtainsClosed: { type: 'boolean' },
        lightsMode: { type: 'string', enum: ['auto', 'on', 'off'] },
        reason: { type: 'string' },
      },
    },
  },
  {
    name: 'office_set_desk_props',
    description: 'Live-place or clear modular physical items on an AI employee desk (coffee mug, notebook, tablet, approval documents, headphones).',
    inputSchema: {
      type: 'object',
      required: ['agentId', 'deskProps'],
      properties: {
        agentId: { type: 'string' },
        title: { type: 'string' },
        deskProps: {
          type: 'object',
          properties: {
            coffee: { type: 'boolean' },
            notebook: { type: 'boolean' },
            tablet: { type: 'boolean' },
            documents: { type: 'boolean' },
            headphones: { type: 'boolean' },
          },
        },
      },
    },
  },
  {
    name: 'office_request_approval',
    description: 'Create an interactive Approve/Reject card for the human owner inside the virtual HQ and place an approval dossier on the agent desk.',
    inputSchema: {
      type: 'object',
      required: ['agentId', 'title'],
      properties: {
        agentId: { type: 'string' },
        sourceApp: { type: 'string' },
        title: { type: 'string' },
        summary: { type: 'string' },
        externalUrl: { type: 'string' },
        callbackUrl: { type: 'string', description: 'Optional HTTPS callback invoked when human approves/rejects' },
      },
    },
  },
  {
    name: 'office_poll_commands',
    description: 'Pull pending human directives and approval decisions queued inside the virtual HQ (works behind NAT/localhost firewalls for Antigravity, Claude Code, Cursor).',
    inputSchema: {
      type: 'object',
      properties: {
        agentId: { type: 'string', description: 'Optional agent filter (e.g., exec-cto)' },
        limit: { type: 'number', minimum: 1, maximum: 25 },
        includeAcked: { type: 'boolean' },
      },
    },
  },
  {
    name: 'office_ack_command',
    description: 'Acknowledge or complete a pulled human command and immediately animate the AI employee and desk props inside the virtual HQ.',
    inputSchema: {
      type: 'object',
      required: ['commandId', 'status'],
      properties: {
        commandId: { type: 'string' },
        agentId: { type: 'string' },
        status: { type: 'string', enum: ['running', 'completed', 'failed'] },
        summary: { type: 'string' },
        externalUrl: { type: 'string' },
        deskProps: {
          type: 'object',
          properties: {
            coffee: { type: 'boolean' },
            notebook: { type: 'boolean' },
            tablet: { type: 'boolean' },
            documents: { type: 'boolean' },
            headphones: { type: 'boolean' },
          },
        },
      },
    },
  },
];
