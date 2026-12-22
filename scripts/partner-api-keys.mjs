#!/usr/bin/env node
/**
 * scripts/partner-api-keys.mjs
 * ---------------------------------------------------------------------------
 * Operator-only CLI for issuing, listing, and revoking sandbox partner VTON API keys.
 *
 * Usage:
 *   node scripts/partner-api-keys.mjs issue --partner "Brand Name" --per-minute 10 --monthly-calls 500 --cost-cap-krw 100000
 *   node scripts/partner-api-keys.mjs list
 *   node scripts/partner-api-keys.mjs revoke --id <keyId>
 *
 * Rules:
 *   - Sandbox keys ONLY (`invtry_sbx_...`). Live mode is rejected everywhere.
 *   - `issue` prints the full key exactly once to stdout and never logs it.
 *   - No HTTP route can issue or revoke partner keys.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_MONTHLY_CALL_LIMIT,
  DEFAULT_MONTHLY_COST_CAP_KRW,
  DEFAULT_PER_MINUTE_LIMIT,
  PARTNER_KEY_MODE_SANDBOX,
  issuePartnerKey,
  listPartnerKeys,
  revokePartnerKey,
} from '../server/partnerApi/keys.js';

const USAGE_TEXT = [
  'Usage:',
  '  node scripts/partner-api-keys.mjs issue --partner "Name" [--per-minute N] [--monthly-calls N] [--cost-cap-krw N]',
  '  node scripts/partner-api-keys.mjs list',
  '  node scripts/partner-api-keys.mjs revoke --id <keyId>',
  '',
].join('\n');

/**
 * Parses CLI arguments for `scripts/partner-api-keys.mjs`.
 * @param {string[]} [argv]
 */
export function parsePartnerKeyCliArgs(argv = []) {
  const args = Array.isArray(argv) ? argv.map(String) : [];
  if (args.length === 0 || args[0] === '--help' || args[0] === '-h') {
    return { ok: true, command: 'help', error: null };
  }

  const command = args[0].trim().toLowerCase();
  if (command !== 'issue' && command !== 'list' && command !== 'revoke') {
    return { ok: false, command, error: `Unknown command: ${command}` };
  }

  /** @type {Record<string, string>} */
  const flags = {};
  for (let i = 1; i < args.length; i += 1) {
    const token = args[i];
    if (token === '--help' || token === '-h') return { ok: true, command: 'help', error: null };
    if (!token.startsWith('--')) {
      return { ok: false, command, error: `Unexpected positional argument: ${token}` };
    }
    const eqIdx = token.indexOf('=');
    let flagName;
    let flagValue;
    if (eqIdx > 2) {
      flagName = token.slice(2, eqIdx);
      flagValue = token.slice(eqIdx + 1);
    } else {
      flagName = token.slice(2);
      if (i + 1 >= args.length) return { ok: false, command, error: `Missing value for --${flagName}` };
      flagValue = args[i + 1];
      i += 1;
    }
    flags[flagName] = flagValue;
  }

  if (command === 'list') {
    const unknown = Object.keys(flags);
    if (unknown.length > 0) {
      return { ok: false, command, error: `Unknown flag(s) for list: ${unknown.join(', ')}` };
    }
    return { ok: true, command: 'list', error: null };
  }

  if (command === 'revoke') {
    for (const k of Object.keys(flags)) {
      if (k !== 'id') return { ok: false, command, error: `Unknown flag for revoke: --${k}` };
    }
    const id = String(flags.id || '').trim();
    if (!id) return { ok: false, command, error: '--id is required for revoke' };
    return { ok: true, command: 'revoke', id, error: null };
  }

  const allowedIssue = new Set(['partner', 'per-minute', 'monthly-calls', 'cost-cap-krw', 'mode']);
  for (const k of Object.keys(flags)) {
    if (!allowedIssue.has(k)) return { ok: false, command, error: `Unknown flag for issue: --${k}` };
  }

  const mode = String(flags.mode ?? PARTNER_KEY_MODE_SANDBOX).trim().toLowerCase();
  if (mode !== PARTNER_KEY_MODE_SANDBOX) {
    return {
      ok: false,
      command,
      error: 'Only sandbox mode is supported; live partner keys cannot be issued.',
    };
  }

  const partner = String(flags.partner || '').trim();
  if (!partner) return { ok: false, command, error: '--partner is required for issue' };

  const parseIntFlag = (name, fallback) => {
    if (!(name in flags)) return { ok: true, value: fallback, error: null };
    const n = Number(flags[name]);
    if (!Number.isInteger(n) || n < 1) {
      return { ok: false, value: 0, error: `--${name} must be a positive integer` };
    }
    return { ok: true, value: n, error: null };
  };

  const perMinute = parseIntFlag('per-minute', DEFAULT_PER_MINUTE_LIMIT);
  if (!perMinute.ok) return { ok: false, command, error: perMinute.error };
  const monthlyCalls = parseIntFlag('monthly-calls', DEFAULT_MONTHLY_CALL_LIMIT);
  if (!monthlyCalls.ok) return { ok: false, command, error: monthlyCalls.error };
  const costCapKrw = parseIntFlag('cost-cap-krw', DEFAULT_MONTHLY_COST_CAP_KRW);
  if (!costCapKrw.ok) return { ok: false, command, error: costCapKrw.error };

  return {
    ok: true,
    command: 'issue',
    partner,
    mode,
    perMinute: perMinute.value,
    monthlyCalls: monthlyCalls.value,
    costCapKrw: costCapKrw.value,
    error: null,
  };
}

/**
 * Executes a partner key CLI command against the given DB adapter.
 * @param {string[]} argv
 * @param {{ db: any; stdout?: { write: (s: string) => any }; stderr?: { write: (s: string) => any } }} deps
 * @returns {Promise<{ exitCode: number }>}
 */
export async function runPartnerKeyCli(argv, { db, stdout = process.stdout, stderr = process.stderr }) {
  const parsed = parsePartnerKeyCliArgs(argv);
  if (!parsed.ok) {
    stderr.write(`Error: ${parsed.error}\n${USAGE_TEXT}`);
    return { exitCode: 1 };
  }

  if (parsed.command === 'help') {
    stdout.write(USAGE_TEXT);
    return { exitCode: 0 };
  }

  if (parsed.command === 'issue') {
    const issued = await issuePartnerKey(db, {
      partnerName: String(parsed.partner || ''),
      mode: parsed.mode,
      perMinuteLimit: parsed.perMinute,
      monthlyCallLimit: parsed.monthlyCalls,
      monthlyCostCapKrw: parsed.costCapKrw,
    });
    const r = issued.record;
    // Print the full key exactly once to stdout; never log or repeat it.
    stdout.write(
      [
        'Issued sandbox partner key (shown once — store securely now):',
        `  id:                 ${r.id}`,
        `  partner:            ${r.partnerName}`,
        `  mode:               ${r.mode}`,
        `  key_prefix:         ${r.keyPrefix}`,
        `  per_minute_limit:   ${r.perMinuteLimit}`,
        `  monthly_call_limit: ${r.monthlyCallLimit}`,
        `  monthly_cost_cap:   ${r.monthlyCostCapKrw} KRW`,
        `  key:                ${issued.key}`,
        '',
      ].join('\n')
    );
    return { exitCode: 0 };
  }

  if (parsed.command === 'list') {
    const keys = await listPartnerKeys(db);
    if (keys.length === 0) {
      stdout.write('No partner API keys found.\n');
      return { exitCode: 0 };
    }
    for (const k of keys) {
      const rev = k.revokedAt ? `\trevoked=${k.revokedAt}` : '';
      stdout.write(
        `${k.id}\t${k.status}\t${k.mode}\t${k.keyPrefix}\t${k.partnerName}\trpm=${k.perMinuteLimit}\tcalls=${k.monthlyCallLimit}\tcap_krw=${k.monthlyCostCapKrw}\tcreated=${k.createdAt}${rev}\n`
      );
    }
    return { exitCode: 0 };
  }

  if (parsed.command === 'revoke') {
    const outcome = await revokePartnerKey(db, String(parsed.id || ''));
    if (outcome.notFound || !outcome.record) {
      stderr.write(`Error: Partner key not found: ${parsed.id}\n`);
      return { exitCode: 1 };
    }
    const label = outcome.alreadyRevoked ? 'Already revoked' : 'Revoked';
    stdout.write(`${label} partner key: ${outcome.record.id} (${outcome.record.partnerName})\n`);
    return { exitCode: 0 };
  }

  stderr.write(USAGE_TEXT);
  return { exitCode: 1 };
}

function isDirectEntrypoint() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  }
}

if (isDirectEntrypoint()) {
  (async () => {
    const { default: db, closeAndFlushDatabase } = await import('../server/db.js');
    try {
      const { exitCode } = await runPartnerKeyCli(process.argv.slice(2), { db });
      process.exitCode = exitCode;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      process.stderr.write(`Error: ${msg}\n`);
      process.exitCode = 1;
    } finally {
      closeAndFlushDatabase();
    }
  })();
}
