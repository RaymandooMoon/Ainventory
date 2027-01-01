/**
 * `hq_*` tables for the Spatial AI HQ product (masterplan §3-1).
 * Portable SQL: runs on node:sqlite / sql.js and on PostgreSQL through
 * `translateSqlForPostgres`. Created lazily and only when HQ is enabled;
 * nothing here is applied to production until the flag is turned on.
 */

export const HQ_TABLES = Object.freeze([
  'hq_users',
  'hq_sessions',
  'hq_workspaces',
  'hq_members',
  'hq_agents',
  'hq_connector_credentials',
  'hq_entitlements',
  'hq_usage_daily',
  'hq_audit_log',
  'hq_agent_tokens',
  'hq_approvals',
  'hq_agent_status',
  'hq_agent_character',
  'hq_agent_progress',
  'hq_agent_work_log',
  'hq_maintenance_state',
  'hq_room_closures',
  'hq_member_closures',
]);

const HQ_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS hq_users (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    provider_subject TEXT NOT NULL,
    email TEXT,
    display_name TEXT,
    locale TEXT NOT NULL DEFAULT 'en',
    created_at TEXT NOT NULL,
    deleted_at TEXT,
    UNIQUE (provider, provider_subject)
  );
  CREATE TABLE IF NOT EXISTS hq_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at_ms BIGINT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS hq_workspaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    template_id TEXT NOT NULL,
    plan TEXT NOT NULL,
    region TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS hq_members (
    workspace_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS hq_agents (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    display_name TEXT NOT NULL,
    tool_kind TEXT NOT NULL,
    appearance_json TEXT,
    appearance_reason TEXT,
    appearance_locked INTEGER NOT NULL DEFAULT 0,
    appearance_proposal_json TEXT,
    appearance_proposal_reason TEXT,
    oauth_client_id TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS hq_connector_credentials (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    ciphertext TEXT NOT NULL,
    masked_prefix TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_polled_at TEXT,
    last_error TEXT,
    last_error_at TEXT
  );
  CREATE TABLE IF NOT EXISTS hq_entitlements (
    workspace_id TEXT PRIMARY KEY,
    plan TEXT NOT NULL,
    max_agents INTEGER NOT NULL,
    appearance_change INTEGER NOT NULL,
    appearance_rechoose_remaining INTEGER NOT NULL,
    gemini_brief_daily INTEGER NOT NULL,
    retention_days INTEGER NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS hq_usage_daily (
    workspace_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    day TEXT NOT NULL,
    source TEXT NOT NULL,
    tokens_in BIGINT NOT NULL DEFAULT 0,
    tokens_out BIGINT NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0,
    errors INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, agent_id, day, source)
  );
  CREATE TABLE IF NOT EXISTS hq_audit_log (
    id TEXT PRIMARY KEY,
    workspace_id TEXT,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    meta_json TEXT NOT NULL,
    at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS hq_agent_tokens (
    token_hash TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_used_at TEXT
  );
  CREATE TABLE IF NOT EXISTS hq_approvals (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    title TEXT NOT NULL,
    detail TEXT,
    status TEXT NOT NULL,
    decided_by TEXT,
    decision_note TEXT,
    created_at TEXT NOT NULL,
    decided_at TEXT
  );
  CREATE TABLE IF NOT EXISTS hq_agent_status (
    agent_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    status TEXT NOT NULL,
    note TEXT,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS hq_agent_status_workspace_idx ON hq_agent_status (workspace_id);
  CREATE TABLE IF NOT EXISTS hq_agent_character (
    agent_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    character_key TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS hq_agent_character_workspace_idx ON hq_agent_character (workspace_id);
  CREATE TABLE IF NOT EXISTS hq_agent_progress (
    agent_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    tasks_total INTEGER NOT NULL DEFAULT 0,
    streak_days INTEGER NOT NULL DEFAULT 0,
    best_streak INTEGER NOT NULL DEFAULT 0,
    last_active_day TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS hq_agent_work_log (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    note TEXT,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    end_status TEXT,
    result TEXT
  );
  CREATE INDEX IF NOT EXISTS hq_agent_work_log_workspace_idx ON hq_agent_work_log (workspace_id, started_at);
  CREATE INDEX IF NOT EXISTS hq_agent_work_log_agent_idx ON hq_agent_work_log (agent_id, ended_at);
  CREATE TABLE IF NOT EXISTS hq_maintenance_state (
    task TEXT PRIMARY KEY,
    failing_since TEXT,
    last_error TEXT,
    last_alert_at TEXT,
    last_ok_at TEXT,
    updated_at TEXT NOT NULL,
    claim_token TEXT,
    claim_expires_at_ms BIGINT,
    pending_ok INTEGER,
    pending_error TEXT,
    pending_at_ms BIGINT
  );
  CREATE TABLE IF NOT EXISTS hq_room_closures (
    workspace_id TEXT PRIMARY KEY,
    tried_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS hq_member_closures (
    workspace_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    ends_at TEXT NOT NULL,
    tried_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS hq_agent_progress_workspace_idx ON hq_agent_progress (workspace_id);
  CREATE INDEX IF NOT EXISTS hq_approvals_workspace_idx ON hq_approvals (workspace_id, status);
  CREATE INDEX IF NOT EXISTS hq_agent_tokens_agent_idx ON hq_agent_tokens (agent_id);
  CREATE INDEX IF NOT EXISTS hq_members_user_idx ON hq_members (user_id);
  CREATE INDEX IF NOT EXISTS hq_agents_workspace_idx ON hq_agents (workspace_id);
  CREATE INDEX IF NOT EXISTS hq_audit_workspace_idx ON hq_audit_log (workspace_id, at);
  CREATE INDEX IF NOT EXISTS hq_usage_workspace_idx ON hq_usage_daily (workspace_id, day);
`;

/** Columns added after their table first shipped. */
const ADDED_COLUMNS = Object.freeze([
  // When a new member confirmed being 14 or older. NULL: joined before the question existed.
  ['hq_users', 'age_confirmed_at TEXT'],
  // What arrived with this key: 'none', 'report' or 'status'. NULL: made before this was recorded.
  ['hq_agent_tokens', 'report_state TEXT'],
  ['hq_connector_credentials', 'last_error TEXT'],
  ['hq_connector_credentials', 'last_error_at TEXT'],
  // NULL for existing keys until their workspace owner confirms being at least 16.
  ['hq_connector_credentials', 'age_confirmed_at TEXT'],
  ['hq_connector_credentials', 'age_confirmed_by TEXT'],
  // Pre-migration totals have no record of missing buckets. Keep their numeric values.
  ['hq_usage_daily', 'tokens_known INTEGER NOT NULL DEFAULT 1'],
  ['hq_usage_daily', 'cost_known INTEGER NOT NULL DEFAULT 1'],
  ['hq_usage_daily', 'connector_id TEXT'],
  ['hq_maintenance_state', 'claim_token TEXT'],
  ['hq_maintenance_state', 'claim_expires_at_ms BIGINT'],
  ['hq_maintenance_state', 'pending_ok INTEGER'],
  ['hq_maintenance_state', 'pending_error TEXT'],
  ['hq_maintenance_state', 'pending_at_ms BIGINT'],
]);

async function ensureAddedColumns(db) {
  if (db.dialect === 'postgres') {
    for (const [table, column] of ADDED_COLUMNS) {
      await db.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column}`);
    }
    return;
  }
  for (const [table, column] of ADDED_COLUMNS) {
    try {
      await db.exec(`ALTER TABLE ${table} ADD COLUMN ${column}`);
    } catch (err) {
      if (!/duplicate column name/i.test(String(err?.message || ''))) throw err;
    }
  }
}

const readyByDb = new WeakMap();

/** Idempotently creates every `hq_*` table; memoized per adapter instance. */
export async function ensureHqSchema(db) {
  if (!db || typeof db.exec !== 'function') {
    throw new Error('HQ requires a database adapter');
  }
  if (!readyByDb.has(db)) {
    const ready = (async () => {
      await db.exec(HQ_SCHEMA_SQL);
      await ensureAddedColumns(db);
    })().catch((err) => {
      readyByDb.delete(db);
      throw err;
    });
    readyByDb.set(db, ready);
  }
  await readyByDb.get(db);
}
