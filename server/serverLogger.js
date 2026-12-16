/**
 * Minimal structured server logger.
 *
 * Writes one JSON line per entry (`severity`, `scope`, `event`, `message`, extra fields), which
 * Cloud Logging parses natively from stdout/stderr. Error messages and string fields are scrubbed
 * of bearer tokens, API keys and credentials before they leave the process.
 *
 * Use it in `catch` blocks instead of swallowing errors silently:
 *   } catch (err) { log.warn('persist_failed', err, { tenantId }); }
 */

/** @type {Array<[RegExp, string]>} */
const SECRET_PATTERNS = [
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 ***'],
  [/\b(?:sk|pk|rk|ghp|gho|ghs|github_pat|xox[abp]|AIza)[-_A-Za-z0-9]{10,}/g, '***'],
  [/\b(api[_-]?key|token|secret|password|passwd|authorization)(["'\s:=]+)[^\s"',;]{4,}/gi, '$1$2***'],
  [/postgres(?:ql)?:\/\/[^\s@]+@/gi, 'postgres://***@'],
];

export function scrubLogText(raw, maxLen = 400) {
  let text = String(raw ?? '');
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    text = text.replace(pattern, replacement);
  }
  return text.length > maxLen ? `${text.slice(0, maxLen)}…` : text;
}

function describeError(err) {
  if (err === null || err === undefined) return {};
  if (err instanceof Error) {
    const code = /** @type {{ code?: unknown }} */ (err).code;
    return {
      error: scrubLogText(err.message),
      errorName: err.name,
      ...(code !== undefined ? { errorCode: String(code) } : {}),
    };
  }
  return { error: scrubLogText(typeof err === 'string' ? err : JSON.stringify(err)) };
}

function scrubFields(fields) {
  const out = {};
  for (const [key, value] of Object.entries(fields || {})) {
    if (value === undefined) continue;
    out[key] = typeof value === 'string' ? scrubLogText(value, 200) : value;
  }
  return out;
}

const SINKS = {
  INFO: (line) => console.info(line),
  WARNING: (line) => console.warn(line),
  ERROR: (line) => console.error(line),
};

/** Silences logs under test runners unless SERVER_LOG_IN_TESTS=1 (keeps test output readable). */
function isMuted(env) {
  const underTest = env.NODE_ENV === 'test' || Boolean(env.NODE_TEST_CONTEXT);
  return underTest && env.SERVER_LOG_IN_TESTS !== '1';
}

/**
 * @param {string} scope short module name, e.g. 'office-platform'
 * @param {{ env?: Record<string, string | undefined>, sink?: (severity: string, line: string) => void }} [options]
 */
export function createServerLogger(scope, { env = process.env, sink = null } = {}) {
  const write = (severity, event, err, fields) => {
    if (!sink && isMuted(env)) return;
    const entry = {
      severity,
      scope,
      event,
      message: `[${scope}] ${event}`,
      ...describeError(err),
      ...scrubFields(fields),
      time: new Date().toISOString(),
    };
    const line = JSON.stringify(entry);
    if (sink) sink(severity, line);
    else SINKS[severity](line);
  };
  return {
    /** @param {string} event @param {Record<string, unknown>} [fields] */
    info: (event, fields = {}) => write('INFO', event, null, fields),
    /** @param {string} event @param {unknown} [err] @param {Record<string, unknown>} [fields] */
    warn: (event, err = null, fields = {}) => write('WARNING', event, err, fields),
    /** @param {string} event @param {unknown} [err] @param {Record<string, unknown>} [fields] */
    error: (event, err = null, fields = {}) => write('ERROR', event, err, fields),
  };
}

/** True for the expected "already applied" errors of idempotent DDL (ADD COLUMN / CREATE INDEX re-runs). */
export function isBenignDdlError(err) {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  // SQLite rejects Postgres-only DDL (`ADD COLUMN IF NOT EXISTS`, `ALTER COLUMN ... TYPE`) with
  // `near "EXISTS"` / `near "TYPE"` syntax errors; those statements are optional there.
  return /already exists|duplicate column|duplicate key name|syntax error at or near "IF"|near "(IF|EXISTS|TYPE|ALTER)": syntax error|cannot alter type of a column used|does not support|BIGSERIAL/i.test(msg);
}
